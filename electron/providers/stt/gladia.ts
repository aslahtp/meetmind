import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs, Config } from '../../shared';
import fs from 'fs';
import * as logger from '../shared/log';
import { fetchJson } from '../shared/http';
import { pollUntil } from '../shared/poll';
import { parseTerms } from '../shared/terms';
import { createSpeakerNamer } from '../shared/words-to-segments';

// Gladia v2: upload the WAV, start a pre-recorded job, poll it, then read its utterances
// (each with a numeric `speaker`). Solaria-1 does code-switching between the listed languages.

const BASE = 'https://api.gladia.io/v2';

function headers(apiKey: string, json = false): Record<string, string> {
  return { 'x-gladia-key': apiKey.trim(), ...(json ? { 'Content-Type': 'application/json' } : {}) };
}

/** Request body for a pre-recorded job. `languages` "en,hi" turns on code-switching. */
function buildJobBody(audioUrl: string, model: string, config: Partial<Config>) {
  const languages = String(config.gladiaLanguages || '').split(',').map((l) => l.trim()).filter(Boolean);
  const body: Record<string, unknown> = { audio_url: audioUrl, model, diarization: true };
  if (languages.length) {
    body.language_config = { languages, code_switching: languages.length > 1 };
  }
  const vocab = parseTerms(config.gladiaVocab, 100);
  if (vocab.length) {
    body.custom_vocabulary = true;
    body.custom_vocabulary_config = { vocabulary: vocab.map((value) => ({ value })) };
  }
  return body;
}

interface GladiaJob {
  status?: string;
  error_code?: number | null;
  result?: {
    transcription?: {
      full_transcript?: string;
      utterances?: Array<{ start?: number; end?: number; text?: string; speaker?: number }>;
    };
  };
}

function parseGladia(input: unknown) {
  const t = (input as GladiaJob | null)?.result?.transcription;
  const name = createSpeakerNamer();
  const segments = (t?.utterances || [])
    .filter((u) => String(u.text || '').trim())
    .map((u) => ({ speaker: name(u.speaker), text: String(u.text).trim(), startTime: Number(u.start) || 0, endTime: Number(u.end) || 0 }));
  if (!segments.length && t?.full_transcript?.trim()) {
    return [{ speaker: 'Speaker 1', text: t.full_transcript.trim(), startTime: 0, endTime: 0 }];
  }
  return segments;
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.gladiaApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Gladia API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;

  onProgress?.(0);
  const form = new FormData();
  form.append('audio', new Blob([new Uint8Array(fs.readFileSync(wavPath))], { type: 'audio/wav' }), 'audio.wav');
  const upload = (await fetchJson(`${BASE}/upload`, { method: 'POST', headers: headers(apiKey), body: form }, {
    label: 'Gladia upload', fetchImpl,
  })) as { audio_url?: string } | null;
  if (!upload?.audio_url) throw new Error('Gladia did not return an audio URL for the upload');
  onProgress?.(0.2);

  const job = (await fetchJson(`${BASE}/pre-recorded`, {
    method: 'POST',
    headers: headers(apiKey, true),
    body: JSON.stringify(buildJobBody(upload.audio_url, model, config)),
  }, { label: 'Gladia', fetchImpl })) as { id?: string } | null;
  if (!job?.id) throw new Error('Gladia did not return a job ID');
  const jobId = job.id;
  logger.info('Gladia job created', { jobId, model });

  const result = await pollUntil(async () => {
    const res = (await fetchJson(`${BASE}/pre-recorded/${encodeURIComponent(jobId)}`, { headers: headers(apiKey) }, {
      label: 'Gladia', fetchImpl,
    })) as GladiaJob | null;
    if (res?.status === 'done') return res;
    if (res?.status === 'error') throw new Error(`Gladia could not transcribe the recording (error ${res.error_code ?? 'unknown'})`);
    return undefined;
  }, { label: 'Gladia', intervalMs: 5000, sleepImpl: deps.sleepImpl, onTick: (f) => onProgress?.(0.2 + f * 0.75) });

  onProgress?.(1);
  const segments = parseGladia(result);
  if (!segments.length) throw new Error('No speech detected in the recording (Gladia returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.gladiaApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Gladia API key is required');
  await fetchJson(`${BASE}/pre-recorded?limit=1`, { headers: headers(apiKey) }, {
    label: 'Gladia',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  });
}

const provider: STTProvider = {
  id: 'gladia',
  name: 'Gladia',
  badge: 'Solaria',
  icon: 'gladia',
  group: 'specialist',
  pricing: 'Free monthly hours, then from about $0.30/hour',
  description:
    'Transcription in 100+ languages with speaker labels. Solaria-1 follows speakers switching between the languages you list, including Hindi, Malayalam, Tamil and Telugu.',
  credentials: [
    {
      configKey: 'gladiaApiKey',
      label: 'Gladia API key',
      type: 'password',
      placeholder: 'Your Gladia key',
      link: { href: 'https://app.gladia.io/apikeys', label: 'Gladia dashboard' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'gladiaLanguages',
      label: 'Spoken languages',
      type: 'select',
      defaultValue: '',
      hint: 'With two languages, Gladia follows speakers switching between them (Solaria-1).',
      choices: [
        { value: '', label: 'Auto-detect' },
        { value: 'en', label: 'English' },
        { value: 'en,hi', label: 'English + Hindi (code-switching)' },
        { value: 'en,ml', label: 'English + Malayalam (code-switching)' },
        { value: 'en,ta', label: 'English + Tamil (code-switching)' },
        { value: 'en,te', label: 'English + Telugu (code-switching)' },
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
      configKey: 'gladiaVocab',
      label: 'Custom vocabulary (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon to recognise more reliably.',
    },
  ],
  guide: [
    { text: 'Go to the Gladia dashboard', url: 'https://app.gladia.io/apikeys' },
    { text: 'Sign up (includes free hours) and copy your API key' },
    { text: 'Paste the key into the Gladia API key field' },
  ],
  models: [
    { id: 'solaria-1', name: 'Solaria-1', badge: 'Default', description: '100+ languages with code-switching, including Indian languages.' },
    { id: 'solaria-3', name: 'Solaria-3', badge: 'European', description: 'Newest model, best on English and European business audio; one language at a time, no Indian languages.' },
  ],
  defaultModel: 'solaria-1',
  capabilities: { diarization: true, languages: ['en', 'hi', 'ml', 'ta', 'te'] },
  transcribe,
  test,
  _internals: { parseGladia, buildJobBody },
};

export default provider;
