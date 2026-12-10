import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs } from '../../shared';
import fs from 'fs';
import { fetchJson, type HttpError } from '../shared/http';
import { transcribeInChunks, type ChunkSegment } from '../shared/chunked-stt';
import { parseTerms } from '../shared/terms';

// OpenAI /v1/audio/transcriptions. Uploads are capped at 25 MB, so the WAV is sent in
// 10-minute windows (about 19 MB each). Response formats differ per model:
//   gpt-4o-transcribe-diarize → diarized_json (segments with speaker letters)
//   whisper-1                 → verbose_json (timed segments)
//   gpt-transcribe, gpt-4o-*  → json (text only, one segment per window)

const OPENAI_BASE = 'https://api.openai.com/v1';
const CHUNK_SECONDS = 10 * 60;
const OVERLAP_SECONDS = 2;
const DIARIZE_MODEL = 'gpt-4o-transcribe-diarize';

function authHeaders(apiKey: string) {
  return { Authorization: `Bearer ${apiKey.trim()}` };
}

function responseFormat(model: string) {
  if (model === DIARIZE_MODEL) return 'diarized_json';
  if (model === 'whisper-1') return 'verbose_json';
  return 'json';
}

/** Multipart form for one window. */
function buildForm(audio: Uint8Array<ArrayBuffer>, model: string, language: string, prompt: string) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', model);
  form.append('response_format', responseFormat(model));
  if (model === DIARIZE_MODEL) {
    form.append('chunking_strategy', 'auto');
    if (language) form.append('language', language);
  } else if (model === 'gpt-transcribe') {
    // gpt-transcribe takes a list of expected languages and literal keywords instead of a prompt.
    if (language) form.append('languages[]', language);
    for (const word of parseTerms(prompt, 100)) form.append('keywords[]', word);
  } else {
    if (language) form.append('language', language);
    if (prompt) form.append('prompt', prompt);
    if (model === 'whisper-1') form.append('timestamp_granularities[]', 'segment');
  }
  return form;
}

interface OpenAITranscription {
  text?: string;
  duration?: number;
  segments?: Array<{ text?: string; start?: number; end?: number; speaker?: string }>;
}

/** One window's response as segments; speaker letters are kept per window (A, B, …). */
function parseOpenAI(input: unknown, chunk: { start: number; end: number; index: number }): ChunkSegment[] {
  const res = input as OpenAITranscription | null;
  const segments: ChunkSegment[] = [];
  for (const s of res?.segments || []) {
    const text = String(s.text || '').trim();
    if (!text) continue;
    const speaker = s.speaker ? String(s.speaker).trim() : '';
    segments.push({
      // Labels restart in every window, so later windows are marked to avoid merging people.
      speaker: speaker ? (chunk.index > 0 ? `Speaker ${speaker} (part ${chunk.index + 1})` : `Speaker ${speaker}`) : 'Speaker 1',
      text,
      startTime: (Number(s.start) || 0) + chunk.start,
      endTime: (Number(s.end) || 0) + chunk.start,
    });
  }
  if (!segments.length && res?.text?.trim()) {
    segments.push({ speaker: 'Speaker 1', text: res.text.trim(), startTime: chunk.start, endTime: chunk.end });
  }
  return segments;
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.openaiApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('OpenAI API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const language = String(config.openaiSttLanguage || '').trim();
  const prompt = String(config.openaiSttPrompt || '').trim();

  const segments = await transcribeInChunks({
    wavPath,
    label: `OpenAI (${model})`,
    chunkSeconds: CHUNK_SECONDS,
    overlapSeconds: OVERLAP_SECONDS,
    request: async (audio) => {
      try {
        return await fetchJson(
          `${OPENAI_BASE}/audio/transcriptions`,
          { method: 'POST', headers: authHeaders(apiKey), body: buildForm(audio, model, language, prompt) },
          { label: 'OpenAI transcription', fetchImpl }
        );
      } catch (thrown) {
        const err = thrown as HttpError;
        if (err.status === 413) throw new Error('OpenAI rejected the audio as too large (25 MB limit per request).');
        throw err;
      }
    },
    parse: (response, chunk) => parseOpenAI(response, chunk),
    onProgress,
    deps,
  });
  if (!segments.length) throw new Error('No speech detected in the recording (OpenAI returned an empty transcript).');
  return segments;
}

async function test({ config, model }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.openaiApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('OpenAI API key is required');
  const res = (await fetchJson(`${OPENAI_BASE}/models`, { headers: authHeaders(apiKey) }, {
    label: 'OpenAI',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  })) as { data?: Array<{ id?: string }> } | null;
  if (model && Array.isArray(res?.data) && res.data.length > 0 && !res.data.some((m) => m?.id === model)) {
    throw new Error(`OpenAI model "${model}" is not available to this API key.`);
  }
}

const provider: STTProvider = {
  id: 'openai',
  name: 'OpenAI',
  badge: 'GPT Transcribe',
  icon: 'openai',
  group: 'cloud',
  pricing: 'Pay-per-minute, about $0.27/hour (GPT Transcribe)',
  description:
    "OpenAI's transcription models. GPT Transcribe is the most accurate but has no speaker labels; GPT-4o Transcribe Diarize labels speakers until it retires in February 2027.",
  credentials: [
    {
      configKey: 'openaiApiKey',
      label: 'OpenAI API key',
      type: 'password',
      placeholder: 'sk-proj-...',
      hint: 'The same OpenAI key is used for OpenAI note generation.',
      link: { href: 'https://platform.openai.com/api-keys', label: 'OpenAI platform' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'openaiSttLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: '',
      hint: 'Setting the language when you know it improves accuracy.',
      choices: [
        { value: '', label: 'Auto-detect' },
        { value: 'en', label: 'English' },
        { value: 'hi', label: 'Hindi' },
        { value: 'ml', label: 'Malayalam' },
        { value: 'ta', label: 'Tamil' },
        { value: 'te', label: 'Telugu' },
        { value: 'es', label: 'Spanish' },
        { value: 'fr', label: 'French' },
        { value: 'de', label: 'German' },
      ],
    },
    {
      configKey: 'openaiSttPrompt',
      label: 'Vocabulary hints (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon. Not used by the diarize model.',
    },
  ],
  guide: [
    { text: 'Go to the OpenAI platform', url: 'https://platform.openai.com/api-keys' },
    { text: 'Sign in, add billing credit, and click "Create new secret key"' },
    { text: 'Paste the key into the OpenAI API key field' },
  ],
  models: [
    { id: 'gpt-transcribe', name: 'GPT Transcribe', badge: 'Default', description: "OpenAI's newest, most accurate transcription model. No speaker labels." },
    { id: DIARIZE_MODEL, name: 'GPT-4o Transcribe Diarize', badge: 'Speakers', description: 'Labels who is speaking. Retires on February 26, 2027.' },
  ],
  olderModels: [
    { id: 'gpt-4o-transcribe', name: 'GPT-4o Transcribe', badge: 'Retiring', description: 'Previous model; retires on February 26, 2027.' },
    { id: 'gpt-4o-mini-transcribe', name: 'GPT-4o Mini Transcribe', badge: 'Retiring', description: 'Cheaper previous model; retires on February 26, 2027.' },
    { id: 'whisper-1', name: 'Whisper', badge: 'Retiring', description: 'Original Whisper with timestamps; retires on February 26, 2027.' },
  ],
  defaultModel: 'gpt-transcribe',
  allowCustomModel: true,
  capabilities: { diarization: false, languages: ['en', 'hi', 'ml', 'ta', 'te'] },
  transcribe,
  test,
  _internals: { parseOpenAI, buildForm },
};

export default provider;
