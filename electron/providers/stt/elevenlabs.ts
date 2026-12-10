import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs } from '../../shared';
import fs from 'fs';
import * as logger from '../shared/log';
import { fetchJson } from '../shared/http';
import { parseTerms } from '../shared/terms';
import { wordsToSegments } from '../shared/words-to-segments';

// ElevenLabs Scribe: one synchronous multipart upload (up to several GB / hours), word-level
// output with `speaker_id`s, which are grouped into segments here.

const BASE = 'https://api.elevenlabs.io/v1';

interface ScribeWord {
  text?: string;
  start?: number;
  end?: number;
  type?: string;
  speaker_id?: string;
}

interface ScribeResponse {
  text?: string;
  words?: ScribeWord[];
}

function parseScribe(input: unknown) {
  const res = input as ScribeResponse | null;
  const words = (res?.words || [])
    .filter((w) => w.type === 'word' || w.type === undefined)
    .map((w) => ({
      text: String(w.text || ''),
      start: Number(w.start) || 0,
      end: Number(w.end) || 0,
      speaker: w.speaker_id,
      // Scribe returns punctuation attached to words, so nothing is a separate mark.
    }));
  const segments = wordsToSegments(words);
  if (!segments.length && res?.text?.trim()) {
    return [{ speaker: 'Speaker 1', text: res.text.trim(), startTime: 0, endTime: 0 }];
  }
  return segments;
}

function buildForm(audio: Buffer, model: string, language: string, keyterms: unknown) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/wav' }), 'audio.wav');
  form.append('model_id', model);
  form.append('diarize', 'true');
  form.append('tag_audio_events', 'false');
  form.append('timestamps_granularity', 'word');
  if (language) {
    // "eng+hin" means: mainly English, with Hindi mixed in (Scribe v3 code-switching).
    const [primary, ...secondary] = language.split('+');
    form.append('language_code', primary);
    if (model === 'scribe_v3') for (const code of secondary) form.append('secondary_language_codes', code);
  }
  for (const term of parseTerms(keyterms, 100, 50)) form.append('keyterms', term);
  return form;
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.elevenlabsApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('ElevenLabs API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const language = String(config.elevenlabsLanguage || '').trim();

  logger.info('ElevenLabs STT', { model, language: language || 'auto' });
  onProgress?.(0.1);
  const res = await fetchJson(
    `${BASE}/speech-to-text`,
    {
      method: 'POST',
      headers: { 'xi-api-key': apiKey.trim() },
      body: buildForm(fs.readFileSync(wavPath), model, language, config.elevenlabsKeyterms),
    },
    { label: 'ElevenLabs', fetchImpl: deps.fetchImpl || globalThis.fetch }
  );
  onProgress?.(1);
  const segments = parseScribe(res);
  if (!segments.length) throw new Error('No speech detected in the recording (ElevenLabs returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.elevenlabsApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('ElevenLabs API key is required');
  await fetchJson(`${BASE}/models`, { headers: { 'xi-api-key': apiKey.trim() } }, {
    label: 'ElevenLabs',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  });
}

const provider: STTProvider = {
  id: 'elevenlabs',
  name: 'ElevenLabs Scribe',
  badge: 'Scribe v3',
  icon: 'elevenlabs',
  group: 'specialist',
  pricing: 'Free monthly minutes, then $0.20/hour',
  description:
    'Highly accurate transcription in 99 languages with speaker labels for up to 32 people. Scribe v3 can follow a second language mixed into the conversation.',
  credentials: [
    {
      configKey: 'elevenlabsApiKey',
      label: 'ElevenLabs API key',
      type: 'password',
      placeholder: 'sk_...',
      link: { href: 'https://elevenlabs.io/app/developers/api-keys', label: 'ElevenLabs keys' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'elevenlabsLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: '',
      hint: 'The mixed options tell Scribe v3 to expect a second language in the same conversation.',
      choices: [
        { value: '', label: 'Auto-detect' },
        { value: 'eng', label: 'English' },
        { value: 'eng+hin', label: 'English mixed with Hindi' },
        { value: 'eng+mal', label: 'English mixed with Malayalam' },
        { value: 'eng+tam', label: 'English mixed with Tamil' },
        { value: 'eng+tel', label: 'English mixed with Telugu' },
        { value: 'hin', label: 'Hindi' },
        { value: 'mal', label: 'Malayalam' },
        { value: 'tam', label: 'Tamil' },
        { value: 'tel', label: 'Telugu' },
        { value: 'spa', label: 'Spanish' },
        { value: 'fra', label: 'French' },
        { value: 'deu', label: 'German' },
      ],
    },
    {
      configKey: 'elevenlabsKeyterms',
      label: 'Key terms (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon (adds a small per-hour charge).',
    },
  ],
  guide: [
    { text: 'Go to ElevenLabs', url: 'https://elevenlabs.io/app/developers/api-keys' },
    { text: 'Sign in and create an API key with Speech to Text access' },
    { text: 'Paste the key into the ElevenLabs API key field' },
  ],
  models: [
    { id: 'scribe_v3', name: 'Scribe v3', badge: 'Default', description: 'Newest Scribe model: fewer errors and mixed-language support.' },
    { id: 'scribe_v2', name: 'Scribe v2', badge: 'Previous', description: 'Previous Scribe model.' },
  ],
  olderModels: [
    { id: 'scribe_v2_medical', name: 'Scribe v2 Medical', badge: 'Medical', description: 'Scribe v2 tuned for clinical vocabulary.' },
  ],
  defaultModel: 'scribe_v3',
  _deprecatedModels: { scribe_v1: 'scribe_v3', scribe_v1_experimental: 'scribe_v3' },
  capabilities: { diarization: true, languages: ['en', 'hi', 'ml', 'ta', 'te'] },
  transcribe,
  test,
  _internals: { parseScribe, buildForm },
};

export default provider;
