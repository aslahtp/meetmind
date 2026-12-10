import type { ProviderTestArgs, STTProvider, STTTranscribeArgs, TranscriptSegment } from '../../shared';
import fs from 'fs';
import path from 'path';
import { errorMessage } from '../../utils/errors';
import * as logger from '../shared/log';
import { httpsPost, httpsGet, sleep } from '../shared/http';
import { SAMPLE_RATE, getWavDurationSeconds, extractWavChunk, planChunks, mergeTranscriptSegments } from '../shared/wav';

// v2 sync recognize is limited to 1 min. When a GCS bucket is set we use BatchRecognize (no chunking).
const V2_MAX_SYNC_SECONDS = 60;
const CHUNK_DURATION_SECONDS = 55;
const OVERLAP_SECONDS = 5;
// v1 longrunningrecognize inline limit: ~10 MB request body.
// 160 s * 16000 Hz * 2 bytes = 5.12 MB raw → ~6.8 MB base64 — safely under the limit.
const V1_MAX_INLINE_SECONDS = 160;
const GCS_TEMP_PREFIX = 'meetmind-temp/';
const V1_MODEL = 'latest_long';
const V2_DEFAULT_MODEL = 'chirp_3';
const V2_DEFAULT_LOCATION = 'us';
const CHIRP_3_LOCATIONS = new Set(['us', 'eu']);

function resolveGoogleLocation(rawLocation: unknown, model: string): string {
  const loc = typeof rawLocation === 'string' ? rawLocation.trim().toLowerCase() : '';
  if (!loc || loc === 'global') return V2_DEFAULT_LOCATION;
  // Chirp 3 GA endpoints are multi-regions (us, eu); avoid sending it to unsupported regions.
  if (model === 'chirp_3' && !CHIRP_3_LOCATIONS.has(loc)) return V2_DEFAULT_LOCATION;
  return loc;
}

function resolveGoogleLanguageCodes(model: string, rawLanguage: unknown): string[] {
  const raw = typeof rawLanguage === 'string' ? rawLanguage.trim() : '';
  if (!raw || raw === 'auto') {
    return model === 'chirp_3' ? ['auto'] : ['en-US', 'ml-IN'];
  }
  const codes = raw.split(',').map((c) => c.trim()).filter(Boolean);
  return codes.length ? codes : (model === 'chirp_3' ? ['auto'] : ['en-US', 'ml-IN']);
}

function buildV2RecognitionConfig({
  model,
  languageCodes,
  enableWordOffsets,
}: {
  model: string;
  languageCodes: string[];
  enableWordOffsets: boolean;
}) {
  const features: Record<string, unknown> = {
    enableWordTimeOffsets: enableWordOffsets,
    enableAutomaticPunctuation: true,
  };
  // Chirp 3 natively supports speaker diarization in both sync Recognize and BatchRecognize.
  if (model === 'chirp_3') {
    features.diarizationConfig = {};
  }
  return {
    // Each WAV file/chunk carries RIFF/fmt/data headers, so autoDecodingConfig avoids
    // mismatches between declared and actual audio properties.
    autoDecodingConfig: {},
    model,
    languageCodes,
    features,
  };
}

// The fields of Google's Speech-to-Text JSON that are read here.
interface GoogleApiError {
  code?: number;
  message?: string;
}

/** v1 gives a string ("1.5s"), v2 an object. */
type TimeOffset = string | { seconds?: string | number; nanos?: number } | null | undefined;

interface GoogleWord {
  word?: string;
  speakerTag?: string | number;
  speakerLabel?: string | number;
  startTime?: TimeOffset;
  endTime?: TimeOffset;
  startOffset?: TimeOffset;
  endOffset?: TimeOffset;
}

interface GoogleRecognizeResponse {
  results?: Array<{ alternatives?: Array<{ transcript?: string; words?: GoogleWord[] }> }>;
}

interface GoogleBatchResponse {
  results?: Record<
    string,
    {
      error?: GoogleApiError;
      inlineResult?: { transcript?: GoogleRecognizeResponse };
      transcript?: GoogleRecognizeResponse;
    }
  >;
}

/** What a synchronous recognize returns: the results, or an error. */
type RecognizeReply = GoogleRecognizeResponse & { error?: GoogleApiError };

/** A long-running operation. */
interface GoogleOperation<R = GoogleRecognizeResponse> {
  error?: GoogleApiError;
  name?: string;
  done?: boolean;
  response?: R;
}

type Segment = { speaker: string; text: string; startTime: number; endTime: number };

// httpsPost/httpsGet return the parsed JSON (or raw text) as `unknown`; these cast it once.
async function postJson<R = GoogleOperation>(url: string, body: unknown, headers?: Record<string, string>) {
  return (await httpsPost(url, body, headers)) as R;
}

async function getJson<R = GoogleOperation>(url: string, headers?: Record<string, string>) {
  return (await httpsGet(url, headers)) as R;
}

/**
 * Obtain a short-lived OAuth2 access token from a service account JSON key.
 * Used for Speech-to-Text v2, which does not accept API keys.
 */
async function getServiceAccountAccessToken(keyFilePath: string) {
  // Only a service-account key is accepted: the auth library no longer loads arbitrary credential
  // files (other credential types can make it call out to commands or URLs named in the file).
  const key = JSON.parse(fs.readFileSync(keyFilePath, 'utf8')) as { type?: unknown; client_email?: unknown; private_key?: unknown };
  if (key.type !== 'service_account' || typeof key.client_email !== 'string' || typeof key.private_key !== 'string') {
    throw new Error('The Google key file isn’t a service account key. Create a JSON key for a service account in Google Cloud.');
  }
  const { JWT } = require('google-auth-library') as typeof import('google-auth-library');
  const client = new JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
  const tokenResponse = await client.getAccessToken();
  return tokenResponse.token;
}

// ── Speech-to-Text v2 (regional endpoint + OAuth Bearer token) ──────────────────
// https://cloud.google.com/speech-to-text/v2/docs/reference/rest/v2/projects.locations.recognizers/recognize

async function recognizeChunkV2(
  base64Audio: string,
  accessToken: string,
  projectId: string,
  location: string,
  model: string,
  languageCodes: string[]
) {
  const recognizer = `projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/recognizers/_`;
  const url = `https://${location}-speech.googleapis.com/v2/${recognizer}:recognize`;

  const body = {
    config: buildV2RecognitionConfig({ model, languageCodes, enableWordOffsets: true }),
    content: base64Audio,
  };

  const response = await postJson<RecognizeReply>(url, body, { Authorization: `Bearer ${accessToken}` });

  if (response.error) {
    throw new Error(`Speech-to-Text v2 error: ${response.error.message}`);
  }

  return response;
}
// ── GCS upload (for v2 BatchRecognize; BatchRecognize only accepts gs:// URIs) ─

function normalizeKeyPath(keyFilePath: string | undefined) {
  if (!keyFilePath || !keyFilePath.trim()) return null;
  const s = keyFilePath.trim().replace(/^["']|["']$/g, '');
  return s ? path.resolve(s) : null;
}

function resolveServiceAccountPath(keyFilePath: string | undefined) {
  return normalizeKeyPath(keyFilePath) || normalizeKeyPath(process.env.GOOGLE_APPLICATION_CREDENTIALS);
}

async function uploadWavToGcs(wavFilePath: string, bucketName: string, keyFilePath: string | undefined) {
  const { Storage } = require('@google-cloud/storage') as typeof import('@google-cloud/storage');
  const keyPath = normalizeKeyPath(keyFilePath);
  const options = keyPath ? { keyFilename: keyPath } : {};
  const storage = new Storage(options);
  const bucket = storage.bucket(bucketName.trim());
  const objectName = `${GCS_TEMP_PREFIX}transcribe-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.wav`;
  const gsUri = `gs://${bucketName.trim()}/${objectName}`;

  logger.info('GCS upload started (WAV/LINEAR16)', {
    bucket: bucketName.trim(),
    objectName,
    wavFilePath,
  });
  await bucket.upload(wavFilePath, {
    destination: objectName,
    metadata: { contentType: 'audio/wav' },
  });
  logger.info('GCS upload completed', { gsUri });
  return gsUri;
}

async function deleteGcsObject(gsUri: string, keyFilePath: string | undefined) {
  try {
    const { Storage } = require('@google-cloud/storage') as typeof import('@google-cloud/storage');
    const match = gsUri.match(/^gs:\/\/([^/]+)\/(.+)$/);
    if (!match) return;
    const [, bucketName, objectName] = match;
    const keyPath = normalizeKeyPath(keyFilePath);
    const options = keyPath ? { keyFilename: keyPath } : {};
    const storage = new Storage(options);
    await storage.bucket(bucketName).file(objectName).delete();
  } catch (err) {
    logger.warn('Failed to delete temp GCS object', { gsUri, error: errorMessage(err) });
  }
}

// ── Speech-to-Text v2 BatchRecognize (long audio, no chunking) ─────────────────
// https://cloud.google.com/speech-to-text/v2/docs/batch-recognize
// Note: v2 does NOT support API key auth; a Bearer token from the service account is required.

// BatchRecognize enforces a 20-minute limit when enableWordTimeOffsets is true.
const BATCH_WORD_OFFSET_MAX_SECONDS = 20 * 60;

async function batchRecognizeV2(
  projectId: string,
  accessToken: string,
  location: string,
  gcsUri: string,
  enableWordOffsets: boolean,
  model: string,
  languageCodes: string[]
) {
  const endpoint = `https://${location}-speech.googleapis.com`;
  const recognizer = `projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/recognizers/_`;
  const url = `${endpoint}/v2/${recognizer}:batchRecognize`;

  const body = {
    config: buildV2RecognitionConfig({ model, languageCodes, enableWordOffsets }),
    files: [{ uri: gcsUri }],
    recognitionOutputConfig: {
      inlineResponseConfig: {},
    },
  };

  const response = await postJson<GoogleOperation>(url, body, { Authorization: `Bearer ${accessToken}` });
  if (response.error) {
    throw new Error(`Speech-to-Text v2 BatchRecognize error: ${response.error.message}`);
  }
  if (!response.name) {
    throw new Error('No operation name returned from BatchRecognize');
  }
  return response.name;
}

async function pollOperationV2(operationName: string, accessToken: string, location: string, maxAttempts = 300) {
  const pollUrl = `https://${location}-speech.googleapis.com/v2/${operationName}`;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await sleep(3000);
    const result = await getJson<GoogleOperation<GoogleBatchResponse>>(pollUrl, { Authorization: `Bearer ${accessToken}` });
    if (result.error) {
      throw new Error(`BatchRecognize operation error: ${result.error.message}`);
    }
    if (result.done) {
      logger.info('BatchRecognize operation completed', { operationName, attempt });
      return result.response;
    }
    logger.debug('BatchRecognize operation still running', { attempt, operationName });
  }
  throw new Error('BatchRecognize operation timed out after 15 minutes');
}
// ── Speech-to-Text v1 (long-running, fallback when no project ID) ──────────────

async function recognizeChunkV1(base64Audio: string, apiKey: string, languageCodes: string[]) {
  const url = `https://speech.googleapis.com/v1/speech:longrunningrecognize?key=${apiKey}`;
  const primary = languageCodes[0] || 'en-US';
  const alternatives = languageCodes.slice(1);

  const body = {
    config: {
      encoding: 'LINEAR16',
      sampleRateHertz: SAMPLE_RATE,
      languageCode: primary,
      ...(alternatives.length ? { alternativeLanguageCodes: alternatives } : {}),
      enableWordTimeOffsets: false,
      enableAutomaticPunctuation: true,
      model: V1_MODEL,
      diarizationConfig: {
        enableSpeakerDiarization: true,
        minSpeakerCount: 2,
        maxSpeakerCount: 6,
      },
    },
    audio: { content: base64Audio },
  };

  const response = await postJson<GoogleOperation>(url, body);

  if (response.error) {
    throw new Error(`STT API error: ${response.error.message}`);
  }

  const operationName = response.name;
  if (!operationName) {
    throw new Error('No operation name returned from STT API');
  }

  return pollOperation(operationName, apiKey);
}

async function pollOperation(operationName: string, apiKey: string, maxAttempts = 180): Promise<GoogleRecognizeResponse | undefined> {
  const pollUrl = `https://speech.googleapis.com/v1/operations/${operationName}?key=${apiKey}`;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await sleep(5000);

    const result = await getJson(pollUrl);

    if (result.error) {
      throw new Error(`STT operation error: ${result.error.message}`);
    }

    if (result.done) {
      return result.response;
    }

    logger.debug('STT operation still running', { attempt, operationName });
  }

  throw new Error('STT operation timed out after 15 minutes');
}

// ── Parse STT response → structured transcript ────────────────────────────────
// Supports both v1 (startTime/endTime, speakerTag) and v2 (startOffset/endOffset, speakerLabel).

/**
 * When a result has no word-level timestamps (e.g. BatchRecognize returned a
 * plain transcript blob), split the text into sentence-sized segments and
 * distribute timestamps proportionally to character count.
 * Handles both Latin punctuation (. ? !) and the Indic danda (।).
 */
function splitTextIntoSegments(text: string, startTime: number, endTime: number): Segment[] {
  const MAX_CHARS = 280;
  if (!text) return [];
  if (text.length <= MAX_CHARS) {
    return [{ speaker: 'Speaker 1', text, startTime, endTime }];
  }

  const secPerChar = (endTime - startTime) / Math.max(text.length, 1);
  // Split after sentence-ending punctuation followed by whitespace
  const sentences = text.split(/(?<=[.?!।])\s+/u).filter(Boolean);

  const segments: Segment[] = [];
  let buffer = '';
  let bufferCharStart = 0;
  let charPos = 0;

  for (const sentence of sentences) {
    const candidate = buffer ? `${buffer} ${sentence}` : sentence;
    if (buffer && candidate.length > MAX_CHARS) {
      segments.push({
        speaker: 'Speaker 1',
        text: buffer.trim(),
        startTime: startTime + bufferCharStart * secPerChar,
        endTime: startTime + charPos * secPerChar,
      });
      bufferCharStart = charPos;
      buffer = sentence;
    } else {
      buffer = candidate;
    }
    charPos += sentence.length + 1; // +1 for the space/split char
  }
  if (buffer) {
    segments.push({
      speaker: 'Speaker 1',
      text: buffer.trim(),
      startTime: startTime + bufferCharStart * secPerChar,
      endTime,
    });
  }
  return segments.length ? segments : [{ speaker: 'Speaker 1', text, startTime, endTime }];
}

function parseTranscriptResponse(response: GoogleRecognizeResponse | null | undefined, timeOffsetSeconds = 0): Segment[] {
  const results = response?.results || [];
  const segments: Segment[] = [];

  for (const result of results) {
    const alternative = result?.alternatives?.[0];
    if (!alternative) continue;

    const words = alternative.words || [];
    if (words.length === 0) {
      // No word timestamps — split by sentence so the transcript viewer shows
      // multiple readable segments instead of one giant blob.
      const text = alternative.transcript || '';
      segments.push(...splitTextIntoSegments(text, timeOffsetSeconds, timeOffsetSeconds));
      continue;
    }

    let currentSpeaker: string | null = null;
    let currentWords: Array<string | undefined> = [];
    let segStartTime = timeOffsetSeconds;
    let segEndTime = timeOffsetSeconds;

    for (const word of words) {
      const rawTag = word.speakerTag ?? word.speakerLabel;
      const speaker = normalizeSpeakerLabel(rawTag);
      const wordStart = parseTimeOffset(word.startTime ?? word.startOffset) + timeOffsetSeconds;
      const wordEnd = parseTimeOffset(word.endTime ?? word.endOffset) + timeOffsetSeconds;

      if (currentSpeaker !== speaker && currentWords.length > 0) {
        segments.push({
          speaker: currentSpeaker!,
          text: currentWords.join(' '),
          startTime: segStartTime,
          endTime: segEndTime,
        });
        currentWords = [];
        segStartTime = wordStart;
      }

      currentSpeaker = speaker;
      currentWords.push(word.word);
      segEndTime = wordEnd;
      if (currentWords.length === 1) segStartTime = wordStart;
    }

    if (currentWords.length > 0) {
      segments.push({
        speaker: currentSpeaker!,
        text: currentWords.join(' '),
        startTime: segStartTime,
        endTime: segEndTime,
      });
    }
  }

  return segments;
}

function parseTimeOffset(offset: TimeOffset) {
  if (!offset) return 0;
  if (typeof offset === 'string') {
    return parseFloat(offset.replace('s', ''));
  }
  if (typeof offset === 'object') {
    return (parseInt(String(offset.seconds || 0))) + (offset.nanos || 0) / 1e9;
  }
  return 0;
}

function normalizeSpeakerLabel(tag: string | number | null | undefined): string {
  if (tag == null) return 'Speaker 1';
  const n = parseInt(String(tag), 10);
  if (!Number.isNaN(n)) return `Speaker ${n}`;
  if (typeof tag === 'string' && /^\d+$/.test(tag.trim())) return `Speaker ${tag.trim()}`;
  return String(tag);
}

// ── Provider ──────────────────────────────────────────────────────────────────

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs): Promise<TranscriptSegment[]> {
  const apiKey = config.googleApiKey;
  const projectId = (config.googleCloudProjectId || '').trim();
  const gcsBucket = (config.googleCloudStorageBucket || '').trim();
  const gcsKeyPath = config.googleCloudStorageKeyPath;

  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);

  // "latest_long" always means Speech-to-Text v1; other models use v2 when a project ID is set.
  const useV2 = Boolean(projectId) && model !== V1_MODEL;
  const useBatch = useV2 && Boolean(gcsBucket);
  const v2Model = model === V1_MODEL ? V2_DEFAULT_MODEL : model;
  const location = resolveGoogleLocation(config.googleCloudLocation, v2Model);
  const languageCodes = resolveGoogleLanguageCodes(useV2 ? v2Model : V1_MODEL, config.googleLanguage);
  const durationSeconds = getWavDurationSeconds(wavPath);

  if (!useV2 && !apiKey) {
    throw new Error('Google API key is required for Speech-to-Text v1 transcription');
  }

  let v2AccessToken: string | null = null;
  if (useV2) {
    const keyPath = resolveServiceAccountPath(gcsKeyPath);
    if (!keyPath) {
      throw new Error(
        'A service account JSON key file is required for Speech-to-Text v2 (API keys are not supported by v2). ' +
        'Set "Service account key path" in Settings, or choose "Latest Long (v1)" / clear Project ID to use an API key.'
      );
    }
    v2AccessToken = (await getServiceAccountAccessToken(keyPath)) || null;
    if (!v2AccessToken) {
      throw new Error('Could not obtain an OAuth2 access token from the Google service account key.');
    }
  }

  logger.info('Google STT', {
    api: useBatch ? `v2 BatchRecognize (${v2Model}, ${location})` : useV2 ? `v2 recognize (${v2Model}, ${location})` : 'v1 (longrunning)',
    languageCodes,
  });

  // v2 + GCS bucket: BatchRecognize (one request, no chunking)
  if (useBatch && v2AccessToken) {
    const gcsUri = await uploadWavToGcs(wavPath, gcsBucket, resolveServiceAccountPath(gcsKeyPath) || gcsKeyPath);

    // Word-level timestamps are only supported by BatchRecognize for files ≤ 20 min.
    // For longer recordings we disable them and the sentence-splitter handles display.
    const enableWordOffsets = durationSeconds <= BATCH_WORD_OFFSET_MAX_SECONDS;
    logger.info('BatchRecognize started', { gcsUri, enableWordOffsets, durationSeconds: Math.round(durationSeconds) });

    try {
      const operationName = await batchRecognizeV2(projectId, v2AccessToken, location, gcsUri, enableWordOffsets, v2Model, languageCodes);
      logger.info('BatchRecognize accepted, polling operation', { operationName });
      onProgress?.(0.2);
      const batchResponse = await pollOperationV2(operationName, v2AccessToken, location);
      onProgress?.(1);
      logger.info('BatchRecognize full response', { responseString: JSON.stringify(batchResponse).substring(0, 2000) });
      const resultsMap = batchResponse?.results || {};
      const firstUri = Object.keys(resultsMap)[0];
      const fileResult = firstUri ? resultsMap[firstUri] : null;

      // Surface per-file errors returned inside the results map
      if (fileResult?.error) {
        throw new Error(`BatchRecognize file error: ${fileResult.error.message}`);
      }

      const transcript = fileResult?.inlineResult?.transcript ?? fileResult?.transcript;
      if (!transcript || !transcript.results) {
        throw new Error('BatchRecognize returned no transcript');
      }
      const parsed = parseTranscriptResponse(transcript);
      logger.info('BatchRecognize transcript parsed', { segmentCount: parsed?.length ?? 0 });
      return parsed;
    } finally {
      await deleteGcsObject(gcsUri, resolveServiceAccountPath(gcsKeyPath) || gcsKeyPath);
      logger.info('Temp GCS object deleted', { gcsUri });
    }
  }

  // v1: one longrunningrecognize. v2 without bucket: sync for short, chunk for long.
  const recognizeChunk = useV2 && v2AccessToken
    ? (base64: string) => recognizeChunkV2(base64, v2AccessToken!, projectId, location, v2Model, languageCodes)
    : (base64: string) => recognizeChunkV1(base64, apiKey!, languageCodes);

  const maxSingleSecs = useV2 ? V2_MAX_SYNC_SECONDS : V1_MAX_INLINE_SECONDS;

  if (durationSeconds <= maxSingleSecs) {
    const base64 = fs.readFileSync(wavPath).toString('base64');
    const response = await recognizeChunk(base64);
    onProgress?.(1);
    return parseTranscriptResponse(response);
  }

  const chunks = planChunks(durationSeconds, CHUNK_DURATION_SECONDS, OVERLAP_SECONDS);
  logger.info('Splitting audio into chunks', { chunkCount: chunks.length, useV2 });

  const segmentGroups: Segment[][] = [];
  for (let i = 0; i < chunks.length; i++) {
    const { start, end } = chunks[i];
    const response = await recognizeChunk(extractWavChunk(wavPath, start, end));
    segmentGroups.push(parseTranscriptResponse(response, start));
    onProgress?.((i + 1) / chunks.length);
  }

  return mergeTranscriptSegments(segmentGroups, OVERLAP_SECONDS);
}

async function test({ config, model }: ProviderTestArgs) {
  // Minimal test: an empty recognize request. 400 means the key is valid and the API is enabled.
  const url = `https://speech.googleapis.com/v1/speech:recognize?key=${config.googleApiKey}`;
  const body = {
    config: { encoding: 'LINEAR16', sampleRateHertz: SAMPLE_RATE, languageCode: 'en-US' },
    audio: { content: '' },
  };
  const result = await postJson<GoogleOperation>(url, body);
  if (result.error && result.error.code !== 400) {
    throw new Error(result.error.message);
  }

  const projectId = (config.googleCloudProjectId || '').trim();
  const useV2 = Boolean(projectId) && model !== V1_MODEL;
  if (useV2) {
    const keyPath = resolveServiceAccountPath(config.googleCloudStorageKeyPath);
    if (!keyPath) {
      throw new Error('Speech-to-Text v2 requires a Service account key path (or GOOGLE_APPLICATION_CREDENTIALS).');
    }
    const token = await getServiceAccountAccessToken(keyPath);
    if (!token) {
      throw new Error('Could not obtain an OAuth2 access token from the Google service account key.');
    }
    const location = resolveGoogleLocation(config.googleCloudLocation, model);
    const recognizer = `projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/recognizers/_`;
    const v2Result = await postJson<GoogleOperation>(
      `https://${location}-speech.googleapis.com/v2/${recognizer}:recognize`,
      { config: buildV2RecognitionConfig({ model, languageCodes: resolveGoogleLanguageCodes(model, config.googleLanguage), enableWordOffsets: false }), content: '' },
      { Authorization: `Bearer ${token}` }
    );
    if (v2Result.error && v2Result.error.code !== 400) {
      throw new Error(`Speech-to-Text v2 error: ${v2Result.error.message}`);
    }
  }
}

const provider: STTProvider = {
  id: 'google',
  name: 'Google Cloud STT',
  badge: 'Chirp 3',
  icon: 'google-cloud',
  group: 'cloud',
  pricing: 'Free tier available (60 mins/mo), then ~$0.016/min',
  description:
    'High accuracy with speaker diarization and automatic multilingual recognition. Best overall for multilingual meetings.',
  credentials: [
    {
      configKey: 'googleApiKey',
      label: 'Google Cloud STT API key',
      type: 'password',
      placeholder: 'AIzaSy...',
      hint: 'Required for Speech-to-Text v1 (Latest Long). You can reuse your Google AI Studio / Gemini API key here.',
      link: { href: 'https://aistudio.google.com/app/apikey', label: 'Get API key' },
      required: true,
    },
    {
      configKey: 'googleCloudProjectId',
      label: 'Google Cloud project ID (optional)',
      type: 'text',
      placeholder: 'my-project-123',
      hint: 'Enables Speech-to-Text v2 (Chirp 3 / Chirp 2) together with a service account key. Leave empty to use v1.',
    },
    {
      configKey: 'googleCloudStorageKeyPath',
      label: 'Service account key path (required for v2)',
      type: 'text',
      placeholder: 'C:\\keys\\service-account.json',
      hint: 'Required for all Speech-to-Text v2 calls (sync and BatchRecognize); v2 does not accept API keys.',
    },
    {
      configKey: 'googleCloudStorageBucket',
      label: 'Cloud Storage bucket (optional)',
      type: 'text',
      placeholder: 'my-bucket',
      hint: 'With a project ID and service account key, enables BatchRecognize for long recordings (no chunking).',
    },
  ],
  options: [
    {
      configKey: 'googleCloudLocation',
      label: 'Speech-to-Text v2 region',
      type: 'select',
      defaultValue: 'us',
      hint: 'Chirp 3 runs on multi-regional endpoints (us or eu), never global.',
      choices: [
        { value: 'us', label: 'US multi-region (recommended)' },
        { value: 'eu', label: 'EU multi-region' },
        { value: 'asia-southeast1', label: 'Singapore (Chirp 2 only)' },
        { value: 'asia-south1', label: 'Mumbai (Chirp 2 only)' },
      ],
    },
    {
      configKey: 'googleLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: 'auto',
      hint: 'Auto-detect uses Chirp 3 multilingual mode (falls back to English + Malayalam on Chirp 2 / v1).',
      choices: [
        { value: 'auto', label: 'Auto-detect (Chirp 3)' },
        { value: 'en-US,ml-IN', label: 'English + Malayalam' },
        { value: 'en-US,hi-IN', label: 'English + Hindi' },
        { value: 'en-US,ta-IN', label: 'English + Tamil' },
        { value: 'en-US,te-IN', label: 'English + Telugu' },
        { value: 'en-US', label: 'English (US)' },
        { value: 'en-GB', label: 'English (UK)' },
        { value: 'en-IN', label: 'English (India)' },
      ],
    },
  ],
  guide: [
    { text: 'Go to Google AI Studio', url: 'https://aistudio.google.com/app/apikey' },
    { text: 'Click "Get API Key" → "Create API Key" (for Speech-to-Text v1)' },
    { text: '(Recommended for Chirp 3) Enable Cloud Speech-to-Text API in Google Cloud Console and create a service account JSON key', url: 'https://console.cloud.google.com/apis/library/speech.googleapis.com' },
    { text: 'Paste your Project ID and service account JSON key path above (add a GCS bucket for chunk-free long recordings)' },
  ],
  models: [
    { id: 'chirp_3', name: 'Chirp 3', badge: 'Default', description: 'Speech-to-Text v2 with automatic language detection and diarization. Requires a project ID and service account key.' },
  ],
  olderModels: [
    { id: 'chirp_2', name: 'Chirp 2', badge: 'v2 Legacy', description: 'Previous-generation Speech-to-Text v2 model (requires a project ID and service account key).' },
    { id: V1_MODEL, name: 'Latest Long', badge: 'v1 · API key', description: 'Speech-to-Text v1 with diarization. Works with just an API key.' },
  ],
  defaultModel: 'chirp_3',
  allowCustomModel: false,
  capabilities: { diarization: true, languages: ['en', 'ml'] },
  transcribe,
  test,
  _requestOptions: ({ model, language }) => ({
    location: resolveGoogleLocation(undefined, model),
    ...buildV2RecognitionConfig({
      model,
      languageCodes: resolveGoogleLanguageCodes(model, language),
      enableWordOffsets: true,
    }),
  }),
};

export default provider;
