import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs, TranscriptSegment } from '../../shared';
import fs from 'fs';
import * as logger from '../shared/log';
import { fetchJson, sleep, type HttpError } from '../shared/http';
import { getWavDurationSeconds, extractWavChunkBuffer, planChunks, mergeTranscriptSegments } from '../shared/wav';

const GROQ_BASE = 'https://api.groq.com/openai/v1';
// Groq's upload cap is 25 MB on the free tier. 16 kHz mono 16-bit WAV is ~1.92 MB/min,
// so 10-minute windows (~19 MB) stay safely under it.
const CHUNK_SECONDS = 10 * 60;
const OVERLAP_SECONDS = 2;
const MAX_RETRIES = 3;

function authHeaders(apiKey: string) {
  return { Authorization: `Bearer ${apiKey.trim()}` };
}

/** The fields of Groq's `verbose_json` transcription that are read here. */
interface GroqTranscription {
  text?: string;
  duration?: number;
  segments?: Array<{ text?: string; start?: number; end?: number }>;
}

/** Map Groq `verbose_json` segments to MeetMind segments, shifted by the chunk offset. */
function parseGroqSegments(input: unknown, offsetSeconds = 0) {
  const response = input as GroqTranscription | null | undefined;
  const raw = Array.isArray(response?.segments) ? response.segments : [];
  const segments: Array<TranscriptSegment & { startTime: number; endTime: number }> = [];
  for (const s of raw) {
    const text = String(s.text || '').trim();
    if (!text) continue;
    segments.push({
      speaker: 'Speaker 1',
      text,
      startTime: (Number(s.start) || 0) + offsetSeconds,
      endTime: (Number(s.end) || 0) + offsetSeconds,
    });
  }
  if (!segments.length && response?.text?.trim()) {
    segments.push({
      speaker: 'Speaker 1',
      text: response.text.trim(),
      startTime: offsetSeconds,
      endTime: offsetSeconds + (Number(response.duration) || 0),
    });
  }
  return segments;
}

async function transcribeChunk(
  audioBuffer: Uint8Array<ArrayBuffer>,
  {
    apiKey,
    model,
    language,
    prompt,
    fetchImpl,
    sleepImpl,
  }: {
    apiKey: string;
    model: string;
    language?: string;
    prompt?: string;
    fetchImpl: typeof fetch;
    sleepImpl: (ms: number) => Promise<void>;
  }
) {
  for (let attempt = 0; ; attempt++) {
    // FormData bodies are single-use, so rebuild on every attempt.
    const form = new FormData();
    form.append('file', new Blob([audioBuffer], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    form.append('timestamp_granularities[]', 'segment');
    if (language) form.append('language', language);
    if (prompt) form.append('prompt', prompt);

    try {
      return await fetchJson(
        `${GROQ_BASE}/audio/transcriptions`,
        { method: 'POST', headers: authHeaders(apiKey), body: form },
        { label: 'Groq transcription', fetchImpl }
      );
    } catch (thrown) {
      const err = thrown as HttpError;
      if (err.status === 429 && attempt < MAX_RETRIES) {
        const waitMs = err.retryAfterMs || 5000 * (attempt + 1);
        logger.warn('Groq rate limited, retrying', { attempt: attempt + 1, waitMs });
        await sleepImpl(waitMs);
        continue;
      }
      if (err.status === 413) {
        throw new Error('Groq rejected the audio chunk as too large (25 MB free-tier limit).');
      }
      throw err;
    }
  }
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.groqApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Groq API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);

  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const sleepImpl = deps.sleepImpl || sleep;
  const durationSeconds = deps.durationSeconds ?? getWavDurationSeconds(wavPath);
  const chunks = planChunks(durationSeconds, CHUNK_SECONDS, OVERLAP_SECONDS);
  const extract = deps.extractChunk || extractWavChunkBuffer;
  const language = (config.groqSttLanguage || '').trim();
  const prompt = (config.groqSttPrompt || '').trim();

  logger.info('Groq STT', { model, chunkCount: chunks.length, durationSeconds: Math.round(durationSeconds) });
  onProgress?.(0);

  const groups = [];
  for (let i = 0; i < chunks.length; i++) {
    const { start, end } = chunks[i];
    const audio = extract(wavPath, start, end);
    const response = await transcribeChunk(audio, { apiKey, model, language, prompt, fetchImpl, sleepImpl });
    groups.push(parseGroqSegments(response, start));
    onProgress?.((i + 1) / chunks.length);
  }

  const segments = mergeTranscriptSegments(groups, OVERLAP_SECONDS);
  if (!segments.length) {
    throw new Error('No speech detected in the recording (Groq returned an empty transcript).');
  }
  return segments;
}

async function test({ config, model }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.groqApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Groq API key is required');
  const res = (await fetchJson(`${GROQ_BASE}/models`, { headers: authHeaders(apiKey) }, {
    label: 'Groq',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  })) as { data?: Array<{ id?: string }> } | null;
  if (model && Array.isArray(res?.data) && res.data.length > 0) {
    const found = res.data.some((m) => m?.id === model);
    if (!found) {
      throw new Error(`Groq model "${model}" was not found in your available models list.`);
    }
  }
}

const provider: STTProvider = {
  id: 'groq',
  name: 'Groq Whisper',
  badge: 'Whisper v3',
  icon: 'groq',
  pricing: 'Free tier available, then from $0.04/hour of audio',
  description:
    'Very fast Whisper transcription on Groq hardware. No speaker diarization, and weaker than Sarvam for English/Indic code-switching.',
  credentials: [
    {
      configKey: 'groqApiKey',
      label: 'Groq API key',
      type: 'password',
      placeholder: 'gsk_...',
      hint: 'The same Groq key is used for Groq note generation.',
      link: { href: 'https://console.groq.com/keys', label: 'Groq console' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'groqSttLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: '',
      hint: 'Setting a language when known speeds up Whisper and reduces misdetections.',
      choices: [
        { value: '', label: 'Auto-detect (99+ languages)' },
        { value: 'en', label: 'English' },
        { value: 'ml', label: 'Malayalam' },
        { value: 'hi', label: 'Hindi' },
        { value: 'ta', label: 'Tamil' },
        { value: 'te', label: 'Telugu' },
        { value: 'es', label: 'Spanish' },
        { value: 'fr', label: 'French' },
        { value: 'de', label: 'German' },
      ],
    },
    {
      configKey: 'groqSttPrompt',
      label: 'Vocabulary hint prompt (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, acronyms, speaker names',
      hint: 'Optional spelling or jargon hints for Whisper (up to ~224 tokens).',
    },
  ],
  guide: [
    { text: 'Go to the Groq Console', url: 'https://console.groq.com/keys' },
    { text: 'Sign up / log in and click "Create API Key"' },
    { text: 'Paste the key into the Groq API key field' },
  ],
  models: [
    { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo', badge: 'Default', description: 'Fastest and cheapest; good accuracy for most meetings.' },
    { id: 'whisper-large-v3', name: 'Whisper Large v3', badge: 'Accurate', description: 'Higher accuracy, slightly slower and pricier.' },
  ],
  defaultModel: 'whisper-large-v3-turbo',
  allowCustomModel: true,
  capabilities: { diarization: false, languages: ['en', 'ml'] },
  transcribe,
  test,
  // exported for unit tests
  _internals: { parseGroqSegments },
};

export default provider;
