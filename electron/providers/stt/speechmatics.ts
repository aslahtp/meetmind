import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs, Config } from '../../shared';
import fs from 'fs';
import * as logger from '../shared/log';
import { fetchJson } from '../shared/http';
import { pollUntil } from '../shared/poll';
import { parseTerms } from '../shared/terms';
import { wordsToSegments } from '../shared/words-to-segments';

// Speechmatics Batch API: create a job (multipart WAV + JSON config), poll until it is done,
// then read the json-v2 transcript, whose words carry `speaker` labels ("S1", "S2", …).

const HOSTS: Record<string, string> = {
  eu1: 'https://eu1.asr.api.speechmatics.com/v2',
  us1: 'https://us1.asr.api.speechmatics.com/v2',
  au1: 'https://au1.asr.api.speechmatics.com/v2',
};

function host(config: Partial<Config>) {
  return HOSTS[String(config.speechmaticsRegion || '').trim()] || HOSTS.eu1;
}

function authHeaders(apiKey: string) {
  return { Authorization: `Bearer ${apiKey.trim()}` };
}

/** The job config. Melia transcribes many languages at once (`multi`) and takes no custom vocabulary. */
function buildJobConfig(model: string, config: Partial<Config>) {
  const melia = model.startsWith('melia');
  const language = melia ? 'multi' : String(config.speechmaticsLanguage || '').trim() || 'auto';
  const transcription: Record<string, unknown> = { language, model, diarization: 'speaker' };
  const vocab = melia ? [] : parseTerms(config.speechmaticsVocab, 1000);
  if (vocab.length) transcription.additional_vocab = vocab.map((content) => ({ content }));
  return { type: 'transcription', transcription_config: transcription };
}

interface SpeechmaticsResult {
  type?: string;
  start_time?: number;
  end_time?: number;
  attaches_to?: string;
  alternatives?: Array<{ content?: string; speaker?: string }>;
}

function parseSpeechmatics(input: unknown) {
  const results = ((input as { results?: SpeechmaticsResult[] } | null)?.results) || [];
  return wordsToSegments(results
    .filter((r) => r.type === 'word' || r.type === 'punctuation' || r.type === 'entity')
    .map((r) => ({
      text: String(r.alternatives?.[0]?.content || ''),
      start: Number(r.start_time) || 0,
      end: Number(r.end_time) || 0,
      speaker: r.alternatives?.[0]?.speaker,
      punctuation: r.type === 'punctuation' && r.attaches_to !== 'next',
    })));
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.speechmaticsApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Speechmatics API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const base = host(config);
  const jobConfig = buildJobConfig(model, config);

  onProgress?.(0);
  const form = new FormData();
  form.append('data_file', new Blob([new Uint8Array(fs.readFileSync(wavPath))], { type: 'audio/wav' }), 'audio.wav');
  form.append('config', JSON.stringify(jobConfig));
  const created = (await fetchJson(`${base}/jobs`, { method: 'POST', headers: authHeaders(apiKey), body: form }, {
    label: 'Speechmatics', fetchImpl,
  })) as { id?: string } | null;
  const jobId = created?.id;
  if (!jobId) throw new Error('Speechmatics did not return a job ID');
  logger.info('Speechmatics job created', { jobId, model, language: jobConfig.transcription_config.language });
  onProgress?.(0.2);

  await pollUntil(async () => {
    const job = (await fetchJson(`${base}/jobs/${encodeURIComponent(jobId)}`, { headers: authHeaders(apiKey) }, {
      label: 'Speechmatics', fetchImpl,
    })) as { job?: { status?: string; errors?: Array<{ message?: string }> } } | null;
    const status = job?.job?.status;
    if (status === 'done') return true;
    if (status === 'rejected' || status === 'deleted' || status === 'expired') {
      const why = job?.job?.errors?.map((e) => e.message).filter(Boolean).join('; ');
      throw new Error(`Speechmatics ${status} the job${why ? `: ${why}` : ''}`);
    }
    return undefined;
  }, { label: 'Speechmatics', intervalMs: 5000, sleepImpl: deps.sleepImpl, onTick: (f) => onProgress?.(0.2 + f * 0.7) });

  const transcript = await fetchJson(
    `${base}/jobs/${encodeURIComponent(jobId)}/transcript?format=json-v2`,
    { headers: authHeaders(apiKey) },
    { label: 'Speechmatics', fetchImpl }
  );
  onProgress?.(1);
  const segments = parseSpeechmatics(transcript);
  if (!segments.length) throw new Error('No speech detected in the recording (Speechmatics returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.speechmaticsApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Speechmatics API key is required');
  await fetchJson(`${host(config)}/jobs?limit=1`, { headers: authHeaders(apiKey) }, {
    label: 'Speechmatics',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  });
}

const provider: STTProvider = {
  id: 'speechmatics',
  name: 'Speechmatics',
  badge: 'Melia',
  icon: 'speechmatics',
  group: 'specialist',
  pricing: 'Free monthly hours, then from about $0.13/hour (Melia)',
  description:
    'Accurate on accents, with speaker labels. Melia transcribes 55+ languages and code-switching in one pass; bilingual packs such as English–Tamil are available too.',
  credentials: [
    {
      configKey: 'speechmaticsApiKey',
      label: 'Speechmatics API key',
      type: 'password',
      placeholder: 'Your Speechmatics key',
      link: { href: 'https://portal.speechmatics.com/settings/api-keys', label: 'Speechmatics portal' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'speechmaticsLanguage',
      label: 'Spoken language (Enhanced and Standard)',
      type: 'select',
      defaultValue: 'auto',
      hint: 'Melia always detects and mixes languages itself. Bilingual packs follow speakers switching between the two.',
      choices: [
        { value: 'auto', label: 'Auto-detect one language' },
        { value: 'en', label: 'English' },
        { value: 'en_ta', label: 'English + Tamil (bilingual)' },
        { value: 'en_ms', label: 'English + Malay (bilingual)' },
        { value: 'cmn_en', label: 'Mandarin + English (bilingual)' },
        { value: 'hi', label: 'Hindi' },
        { value: 'ta', label: 'Tamil' },
        { value: 'bn', label: 'Bengali' },
        { value: 'es', label: 'Spanish' },
        { value: 'fr', label: 'French' },
        { value: 'de', label: 'German' },
      ],
    },
    {
      configKey: 'speechmaticsVocab',
      label: 'Custom vocabulary (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon (Enhanced and Standard only).',
    },
    {
      configKey: 'speechmaticsRegion',
      label: 'Region',
      type: 'select',
      defaultValue: 'eu1',
      hint: 'Where your audio is processed. Keys work in every region of your account.',
      choices: [
        { value: 'eu1', label: 'Europe (eu1)' },
        { value: 'us1', label: 'United States (us1)' },
        { value: 'au1', label: 'Australia (au1)' },
      ],
    },
  ],
  guide: [
    { text: 'Go to the Speechmatics portal', url: 'https://portal.speechmatics.com/settings/api-keys' },
    { text: 'Sign up (includes free hours) and generate an API key' },
    { text: 'Paste the key into the Speechmatics API key field' },
  ],
  models: [
    { id: 'melia-1', name: 'Melia 1', badge: 'Default', description: 'Multilingual model: 55+ languages and code-switching in one transcript.' },
    { id: 'enhanced', name: 'Enhanced', badge: 'Accurate', description: 'Highest accuracy for one language or a bilingual pack, with custom vocabulary.' },
    { id: 'standard', name: 'Standard', badge: 'Budget', description: 'Faster and cheaper single-language model.' },
  ],
  defaultModel: 'melia-1',
  capabilities: { diarization: true, languages: ['multi', 'en', 'hi', 'ta'] },
  transcribe,
  test,
  _internals: { parseSpeechmatics, buildJobConfig },
};

export default provider;
