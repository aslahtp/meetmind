import type { STTProvider, TranscriptSegment } from '../../shared';
import fs from 'fs';
import path from 'path';
import * as logger from '../shared/log';
import { httpsPost, httpsGet, httpsPut, sleep } from '../shared/http';
import { getWavDurationSeconds } from '../shared/wav';

const SARVAM_API_BASE = 'https://api.sarvam.ai';
const SARVAM_POLL_INTERVAL_MS = 5000;
const SARVAM_POLL_TIMEOUT_MS = 30 * 60 * 1000;
const VALID_SARVAM_MODES = new Set(['codemix', 'transcribe', 'translate', 'verbatim', 'translit']);

function parseSarvamKeyterms(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    let term = part.trim();
    if (!term) continue;
    if (term.length > 64) term = term.slice(0, 64).trim();
    if (!term || seen.has(term)) continue;
    seen.add(term);
    out.push(term);
    if (out.length >= 50) break;
  }
  return out;
}

function buildSarvamJobParameters({
  model,
  mode,
  languageCode,
  keyterms,
}: {
  model: string;
  mode?: unknown;
  languageCode?: unknown;
  keyterms?: unknown;
}) {
  const safeMode = typeof mode === 'string' && VALID_SARVAM_MODES.has(mode) ? mode : 'codemix';
  const safeLang = typeof languageCode === 'string' && languageCode.trim() ? languageCode.trim() : 'unknown';
  const params: Record<string, unknown> = {
    model,
    mode: safeMode,
    language_code: safeLang,
    with_timestamps: true,
    with_diarization: true,
  };
  // Keyterms biasing is exclusive to saaras:v4 (older saaras:v3 / saarika models reject it).
  if (model === 'saaras:v4') {
    const terms = parseSarvamKeyterms(keyterms);
    if (terms.length > 0) params.keyterms = terms;
  }
  return params;
}

/** The fields of Sarvam's JSON responses (jobs, downloads, transcripts) that are read here. */
interface SarvamJson {
  error?: { message?: string; code?: string };
  job_id?: string;
  job_state?: string;
  error_message?: string;
  storage_container_type?: string;
  job_details?: Array<{ outputs?: Array<{ file_name?: string }> }>;
  upload_urls?: Record<string, { file_url?: string }>;
  download_urls?: Record<string, { file_url?: string }>;
  diarized_transcript?: {
    entries?: Array<{
      transcript?: string;
      speaker_id?: string | number;
      start_time_seconds?: number;
      end_time_seconds?: number;
    }>;
  };
  timestamps?: { chunks?: string[]; start_time_seconds?: number[]; end_time_seconds?: number[] };
  transcript?: string;
  language_code?: string;
}

function sarvamHeaders(apiKey: string) {
  return { 'api-subscription-key': apiKey.trim() };
}

function throwIfSarvamError(response: unknown, fallbackMessage: string) {
  if (!response || typeof response !== 'object') return;
  const result = response as SarvamJson;
  if (result.error) {
    const message = result.error.message || result.error.code || fallbackMessage;
    throw new Error(message);
  }
}

async function sarvamPost(path: string, apiKey: string, body: unknown) {
  const result = await httpsPost(
    `${SARVAM_API_BASE}${path}`,
    body,
    { ...sarvamHeaders(apiKey), 'Content-Type': 'application/json' }
  );
  throwIfSarvamError(result, 'Sarvam AI request failed');
  return result as SarvamJson;
}

async function sarvamGet(path: string, apiKey: string) {
  const result = await httpsGet(`${SARVAM_API_BASE}${path}`, sarvamHeaders(apiKey));
  throwIfSarvamError(result, 'Sarvam AI request failed');
  return result as SarvamJson;
}

function formatSarvamSpeaker(speakerId: string | number | null | undefined) {
  const raw = speakerId != null ? String(speakerId).trim() : '0';
  if (/^\d+$/.test(raw)) {
    return `Speaker ${Number(raw) + 1}`;
  }
  return raw;
}

function parseSarvamTranscriptResponse(response: SarvamJson | null | undefined, durationFallback = 0) {
  const segments: TranscriptSegment[] = [];

  if (Array.isArray(response?.diarized_transcript?.entries) && response.diarized_transcript.entries.length > 0) {
    for (const entry of response.diarized_transcript.entries) {
      const text = entry.transcript || '';
      if (!text.trim()) continue;
      segments.push({
        speaker: formatSarvamSpeaker(entry.speaker_id),
        text,
        startTime: typeof entry.start_time_seconds === 'number' ? entry.start_time_seconds : 0,
        endTime: typeof entry.end_time_seconds === 'number' ? entry.end_time_seconds : durationFallback,
      });
    }
  } else if (Array.isArray(response?.timestamps?.chunks) && response.timestamps.chunks.length > 0) {
    const starts = response.timestamps.start_time_seconds || [];
    const ends = response.timestamps.end_time_seconds || [];
    for (let i = 0; i < response.timestamps.chunks.length; i++) {
      const text = response.timestamps.chunks[i] || '';
      if (!text.trim()) continue;
      segments.push({
        speaker: 'Speaker 1',
        text,
        startTime: typeof starts[i] === 'number' ? starts[i] : 0,
        endTime: typeof ends[i] === 'number' ? ends[i] : durationFallback,
      });
    }
  } else if (response?.transcript?.trim()) {
    segments.push({
      speaker: 'Speaker 1',
      text: response.transcript.trim(),
      startTime: 0,
      endTime: durationFallback,
    });
  }

  return segments;
}

async function pollSarvamJob(jobId: string, apiKey: string, onProgress?: (percent: number) => void) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < SARVAM_POLL_TIMEOUT_MS) {
    const status = await sarvamGet(`/speech-to-text/job/v1/${encodeURIComponent(jobId)}/status`, apiKey);
    const jobState = status.job_state;

    if (jobState === 'Completed' || jobState === 'PartiallyCompleted') {
      onProgress?.(0.95);
      return status;
    }
    if (jobState === 'Failed') {
      throw new Error(status.error_message || 'Sarvam AI transcription job failed');
    }

    const elapsed = Date.now() - startedAt;
    onProgress?.(0.3 + Math.min(0.6, elapsed / SARVAM_POLL_TIMEOUT_MS * 0.6));
    await sleep(SARVAM_POLL_INTERVAL_MS);
  }

  throw new Error('Sarvam AI transcription timed out after 30 minutes');
}

async function downloadSarvamJobResult(jobId: string, apiKey: string, status: SarvamJson) {
  const outputFiles: string[] = [];
  for (const task of status.job_details || []) {
    for (const output of task.outputs || []) {
      if (output?.file_name) outputFiles.push(output.file_name);
    }
  }

  if (!outputFiles.length) {
    throw new Error('Sarvam AI returned no transcript output files');
  }

  const downloadResponse = await sarvamPost('/speech-to-text/job/v1/download-files', apiKey, {
    job_id: jobId,
    files: outputFiles,
  });

  const downloadUrls = downloadResponse.download_urls || {};
  const firstFile = outputFiles.find((name) => downloadUrls[name]?.file_url);
  if (!firstFile) {
    throw new Error('Sarvam AI did not return a download URL for the transcript');
  }

  return (await httpsGet(downloadUrls[firstFile].file_url!)) as SarvamJson;
}

async function transcribeWithSarvam(
  wavFilePath: string,
  apiKey: string | undefined,
  model: string,
  options: { mode?: string; languageCode?: string; keyterms?: string },
  onProgress?: (percent: number) => void
) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Sarvam AI API key is required for transcription');
  }
  if (!fs.existsSync(wavFilePath)) {
    throw new Error(`Audio file not found: ${wavFilePath}`);
  }

  const trimmedKey = apiKey.trim();
  const durationSeconds = getWavDurationSeconds(wavFilePath) || 0;
  const fileName = path.basename(wavFilePath);
  const audioBuffer = fs.readFileSync(wavFilePath);

  onProgress?.(0);

  const createResponse = await sarvamPost('/speech-to-text/job/v1', trimmedKey, {
    job_parameters: buildSarvamJobParameters({
      model,
      mode: options.mode,
      languageCode: options.languageCode,
      keyterms: options.keyterms,
    }),
  });

  const jobId = createResponse.job_id;
  if (!jobId) {
    throw new Error('Sarvam AI did not return a job ID');
  }

  onProgress?.(0.1);

  const uploadResponse = await sarvamPost('/speech-to-text/job/v1/upload-files', trimmedKey, {
    job_id: jobId,
    files: [fileName],
  });

  const uploadDetails = uploadResponse.upload_urls?.[fileName];
  if (!uploadDetails?.file_url) {
    throw new Error(`Sarvam AI did not return an upload URL for ${fileName}`);
  }

  const uploadHeaders: Record<string, string> = { 'Content-Type': 'audio/wav' };
  const storageType = uploadResponse.storage_container_type || createResponse.storage_container_type;
  if (storageType === 'Azure' || storageType === 'Azure_V1') {
    uploadHeaders['x-ms-blob-type'] = 'BlockBlob';
  }

  await httpsPut(uploadDetails.file_url, audioBuffer, uploadHeaders);
  onProgress?.(0.2);

  await sarvamPost(`/speech-to-text/job/v1/${encodeURIComponent(jobId)}/start`, trimmedKey, {});
  onProgress?.(0.3);

  const status = await pollSarvamJob(jobId, trimmedKey, onProgress);
  const result = await downloadSarvamJobResult(jobId, trimmedKey, status);
  const segments = parseSarvamTranscriptResponse(result, durationSeconds);

  if (!segments.length) {
    throw new Error('No speech detected in the recording (Sarvam AI returned an empty transcript).');
  }

  onProgress?.(1);
  logger.info('Sarvam AI transcription complete', {
    jobId,
    segmentCount: segments.length,
    languageCode: result?.language_code,
  });

  return segments;
}

async function testSarvam(apiKey: string | undefined) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Sarvam AI API key is required');
  }

  const result = await httpsPost(
    `${SARVAM_API_BASE}/translate`,
    {
      input: 'Hello',
      source_language_code: 'auto',
      target_language_code: 'ml-IN',
      speaker_gender: 'Male',
    },
    { ...sarvamHeaders(apiKey), 'Content-Type': 'application/json' }
  );
  throwIfSarvamError(result, 'Invalid Sarvam AI API key');
}


const provider: STTProvider = {
  id: 'sarvam',
  name: 'Sarvam AI',
  badge: 'Saaras v4',
  icon: 'sarvam',
  group: 'indic-fast',
  pricing: 'Pay-as-you-go, INR-based billing (~₹0.50/min)',
  description:
    'Built specifically for Indian languages and Global English with seamless English-Indic code-switching. Requires Sarvam API key.',
  credentials: [
    {
      configKey: 'sarvamApiKey',
      label: 'Sarvam AI API key',
      type: 'password',
      placeholder: 'sarvam_api_key_...',
      hint: 'High accuracy transcription for 22 Indian languages + English, with seamless code-switching.',
      link: { href: 'https://dashboard.sarvam.ai', label: 'Sarvam dashboard' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'sarvamMode',
      label: 'Output mode',
      type: 'select',
      defaultValue: 'codemix',
      hint: 'Code-mix keeps English words in English and Indic words in native script.',
      choices: [
        { value: 'codemix', label: 'Code-mix (English + Indic, default)' },
        { value: 'transcribe', label: 'Transcribe (original spoken language)' },
        { value: 'translate', label: 'Translate directly to English' },
        { value: 'verbatim', label: 'Verbatim (keep fillers & disfluencies)' },
        { value: 'translit', label: 'Transliterate (Latin script)' },
      ],
    },
    {
      configKey: 'sarvamLanguageCode',
      label: 'Spoken language',
      type: 'select',
      defaultValue: 'unknown',
      hint: 'Auto-detect works across all 23 languages; choosing a known language improves accuracy and latency.',
      choices: [
        { value: 'unknown', label: 'Auto-detect (23 languages)' },
        { value: 'en-IN', label: 'English (India)' },
        { value: 'hi-IN', label: 'Hindi' },
        { value: 'ml-IN', label: 'Malayalam' },
        { value: 'ta-IN', label: 'Tamil' },
        { value: 'te-IN', label: 'Telugu' },
        { value: 'kn-IN', label: 'Kannada' },
        { value: 'bn-IN', label: 'Bengali' },
        { value: 'mr-IN', label: 'Marathi' },
        { value: 'gu-IN', label: 'Gujarati' },
        { value: 'pa-IN', label: 'Punjabi' },
        { value: 'od-IN', label: 'Odia' },
      ],
    },
    {
      configKey: 'sarvamKeyterms',
      label: 'Key terms (optional, Saaras v4)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, UPI, speaker names',
      hint: 'Comma-separated names, brands, or technical jargon (up to 50 terms, ≤64 chars each; Saaras v4 only).',
    },
  ],
  guide: [
    { text: 'Go to the Sarvam AI Dashboard', url: 'https://dashboard.sarvam.ai' },
    { text: 'Sign up / log in and open "API Keys"' },
    { text: 'Create a new key and paste it into the Sarvam API key field' },
  ],
  models: [
    { id: 'saaras:v4', name: 'Saaras v4', badge: 'Default', description: 'Latest flagship model for 22 Indian languages + Global English, keyterm biasing, code-mix mode, and diarization.' },
  ],
  olderModels: [
    { id: 'saaras:v3', name: 'Saaras v3', badge: 'Legacy', description: 'Previous-generation Saaras model with code-mix mode and diarization (no keyterm biasing).' },
  ],
  defaultModel: 'saaras:v4',
  allowCustomModel: true,
  capabilities: { diarization: true, languages: ['en', 'ml', 'hi', 'ta', 'te'] },
  transcribe: ({ wavPath, model, config, onProgress }) =>
    transcribeWithSarvam(
      wavPath,
      config.sarvamApiKey,
      model,
      {
        mode: config.sarvamMode,
        languageCode: config.sarvamLanguageCode,
        keyterms: config.sarvamKeyterms,
      },
      onProgress
    ),
  test: ({ config }) => testSarvam(config.sarvamApiKey),
  _requestOptions: ({ model, keyterms }) => buildSarvamJobParameters({ model, keyterms }),
};

export default provider;
