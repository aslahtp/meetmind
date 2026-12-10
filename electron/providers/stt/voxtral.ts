import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs } from '../../shared';
import fs from 'fs';
import { fetchJson } from '../shared/http';
import { transcribeInChunks, type ChunkSegment } from '../shared/chunked-stt';
import { parseTerms } from '../shared/terms';
import { createSpeakerNamer } from '../shared/words-to-segments';

// Mistral Voxtral transcription (/v1/audio/transcriptions) with diarization. A request is
// limited to about an hour of audio, so longer recordings go in 50-minute windows; speaker
// labels restart in each window and are marked with the part number.

const BASE = 'https://api.mistral.ai/v1';
const CHUNK_SECONDS = 50 * 60;
const OVERLAP_SECONDS = 2;

function authHeaders(apiKey: string) {
  return { Authorization: `Bearer ${apiKey.trim()}` };
}

function buildForm(audio: Uint8Array<ArrayBuffer>, model: string, language: string, contextTerms: unknown) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', model);
  form.append('diarize', 'true');
  form.append('timestamp_granularities', 'segment');
  if (language) form.append('language', language);
  for (const term of parseTerms(contextTerms, 100)) form.append('context_bias', term);
  return form;
}

interface VoxtralResponse {
  text?: string;
  segments?: Array<{ text?: string; start?: number; end?: number; speaker_id?: string | number | null; speaker?: string | number | null }>;
}

function parseVoxtral(input: unknown, chunk: { start: number; end: number; index: number }): ChunkSegment[] {
  const res = input as VoxtralResponse | null;
  const name = createSpeakerNamer();
  const segments: ChunkSegment[] = [];
  for (const s of res?.segments || []) {
    const text = String(s.text || '').trim();
    if (!text) continue;
    const speaker = name(s.speaker_id ?? s.speaker);
    segments.push({
      speaker: chunk.index > 0 ? `${speaker} (part ${chunk.index + 1})` : speaker,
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
  const apiKey = config.mistralApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Mistral API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const language = String(config.voxtralLanguage || '').trim();

  const segments = await transcribeInChunks({
    wavPath,
    label: `Voxtral (${model})`,
    chunkSeconds: CHUNK_SECONDS,
    overlapSeconds: OVERLAP_SECONDS,
    request: (audio) => fetchJson(
      `${BASE}/audio/transcriptions`,
      { method: 'POST', headers: authHeaders(apiKey), body: buildForm(audio, model, language, config.voxtralContext) },
      { label: 'Mistral transcription', fetchImpl }
    ),
    parse: parseVoxtral,
    onProgress,
    deps,
  });
  if (!segments.length) throw new Error('No speech detected in the recording (Voxtral returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.mistralApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Mistral API key is required');
  await fetchJson(`${BASE}/models`, { headers: authHeaders(apiKey) }, {
    label: 'Mistral',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  });
}

const provider: STTProvider = {
  id: 'voxtral',
  name: 'Mistral Voxtral',
  badge: 'Transcribe 3',
  icon: 'mistral',
  group: 'cloud',
  pricing: 'From about $0.21/hour',
  description:
    "Mistral's Voxtral transcription models with speaker labels, among the cheapest accurate options. 53 languages, including Hindi.",
  credentials: [
    {
      configKey: 'mistralApiKey',
      label: 'Mistral API key',
      type: 'password',
      placeholder: 'Your Mistral key',
      hint: 'The same Mistral key is used for Mistral note generation.',
      link: { href: 'https://console.mistral.ai/api-keys', label: 'Mistral console' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'voxtralLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: '',
      hint: 'Setting the language when you know it improves accuracy.',
      choices: [
        { value: '', label: 'Auto-detect' },
        { value: 'en', label: 'English' },
        { value: 'hi', label: 'Hindi' },
        { value: 'es', label: 'Spanish' },
        { value: 'fr', label: 'French' },
        { value: 'de', label: 'German' },
        { value: 'it', label: 'Italian' },
        { value: 'pt', label: 'Portuguese' },
      ],
    },
    {
      configKey: 'voxtralContext',
      label: 'Context terms (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon to bias the transcription.',
    },
  ],
  guide: [
    { text: 'Go to the Mistral console', url: 'https://console.mistral.ai/api-keys' },
    { text: 'Sign in, choose a plan and create an API key' },
    { text: 'Paste the key into the Mistral API key field' },
  ],
  models: [
    { id: 'voxtral-small-transcribe-3-0', name: 'Voxtral Small Transcribe 3', badge: 'Default', description: 'Most accurate Voxtral model, with diarization (preview).' },
    { id: 'voxtral-mini-transcribe-3-0', name: 'Voxtral Mini Transcribe 3', badge: 'Low cost', description: 'Smaller, cheaper Voxtral 3 model, with diarization (preview).' },
  ],
  olderModels: [
    { id: 'voxtral-mini-latest', name: 'Voxtral Mini Transcribe 2', badge: 'Retiring', description: 'Previous generation; retires on April 30, 2027.' },
  ],
  defaultModel: 'voxtral-small-transcribe-3-0',
  allowCustomModel: true,
  _deprecatedModels: { 'voxtral-mini-2602': 'voxtral-mini-transcribe-3-0' },
  capabilities: { diarization: true, languages: ['en', 'hi'] },
  transcribe,
  test,
  _internals: { parseVoxtral, buildForm },
};

export default provider;
