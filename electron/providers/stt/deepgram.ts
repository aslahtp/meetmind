import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs, Config } from '../../shared';
import fs from 'fs';
import * as logger from '../shared/log';
import { fetchJson } from '../shared/http';
import { parseTerms } from '../shared/terms';
import { createSpeakerNamer, wordsToSegments } from '../shared/words-to-segments';

// Deepgram pre-recorded transcription: one synchronous request with the WAV as the body
// (files up to 2 GB), speaker diarization and multilingual code-switching (`language=multi`).

const HOSTS: Record<string, string> = {
  us: 'https://api.deepgram.com',
  eu: 'https://api.eu.deepgram.com',
};

function host(config: Partial<Config>) {
  return HOSTS[String(config.deepgramRegion || '').trim()] || HOSTS.us;
}

function authHeaders(apiKey: string) {
  return { Authorization: `Token ${apiKey.trim()}` };
}

/** Query string for a transcription request. */
function buildQuery(model: string, config: Partial<Config>) {
  const params = new URLSearchParams({
    model,
    smart_format: 'true',
    punctuate: 'true',
    utterances: 'true',
    diarize_model: 'latest',
  });
  const language = String(config.deepgramLanguage || '').trim() || (model.startsWith('nova-3') ? 'multi' : '');
  if (language === 'detect') params.set('detect_language', 'true');
  else if (language) params.set('language', language);
  // Keyterm prompting is Nova-3 only; each term is its own parameter.
  if (model.startsWith('nova-3')) {
    for (const term of parseTerms(config.deepgramKeyterms, 100)) params.append('keyterm', term);
  }
  return params;
}

interface DeepgramWord {
  word?: string;
  punctuated_word?: string;
  start?: number;
  end?: number;
  speaker?: number;
}

interface DeepgramResponse {
  results?: {
    utterances?: Array<{ start?: number; end?: number; transcript?: string; speaker?: number }>;
    channels?: Array<{ alternatives?: Array<{ transcript?: string; words?: DeepgramWord[] }> }>;
  };
}

/** Utterances when present, else words grouped by speaker, else the plain transcript. */
function parseDeepgram(input: unknown) {
  const res = input as DeepgramResponse | null;
  const name = createSpeakerNamer();
  const utterances = res?.results?.utterances || [];
  const fromUtterances = utterances
    .filter((u) => String(u.transcript || '').trim())
    .map((u) => ({
      speaker: name(u.speaker),
      text: String(u.transcript).trim(),
      startTime: Number(u.start) || 0,
      endTime: Number(u.end) || 0,
    }));
  if (fromUtterances.length) return fromUtterances;

  const alt = res?.results?.channels?.[0]?.alternatives?.[0];
  const words = (alt?.words || []).map((w) => ({
    text: String(w.punctuated_word || w.word || ''),
    start: Number(w.start) || 0,
    end: Number(w.end) || 0,
    speaker: w.speaker,
  }));
  if (words.length) return wordsToSegments(words, { nameSpeaker: name });
  const text = String(alt?.transcript || '').trim();
  return text ? [{ speaker: 'Speaker 1', text, startTime: 0, endTime: 0 }] : [];
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.deepgramApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Deepgram API key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;

  const query = buildQuery(model, config);
  logger.info('Deepgram STT', { model, language: query.get('language') || 'detect' });
  onProgress?.(0.1);
  const audio = fs.readFileSync(wavPath);
  const res = await fetchJson(
    `${host(config)}/v1/listen?${query}`,
    { method: 'POST', headers: { ...authHeaders(apiKey), 'Content-Type': 'audio/wav' }, body: new Uint8Array(audio) },
    { label: 'Deepgram', fetchImpl }
  );
  onProgress?.(1);
  const segments = parseDeepgram(res);
  if (!segments.length) throw new Error('No speech detected in the recording (Deepgram returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.deepgramApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Deepgram API key is required');
  await fetchJson(`${host(config)}/v1/projects`, { headers: authHeaders(apiKey) }, {
    label: 'Deepgram',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  });
}

const provider: STTProvider = {
  id: 'deepgram',
  name: 'Deepgram',
  badge: 'Nova-3',
  icon: 'deepgram',
  group: 'specialist',
  pricing: '$200 free credit, then from $0.29/hour (Nova-3)',
  description:
    'Fast, accurate transcription with speaker labels. Nova-3 Multilingual handles 55 languages and switches between them mid-sentence (Hinglish and more).',
  credentials: [
    {
      configKey: 'deepgramApiKey',
      label: 'Deepgram API key',
      type: 'password',
      placeholder: 'Your Deepgram key',
      link: { href: 'https://console.deepgram.com/', label: 'Deepgram console' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'deepgramLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: 'multi',
      hint: 'Multilingual follows speakers switching languages (e.g. English and Hindi). Malayalam needs its own setting.',
      choices: [
        { value: 'multi', label: 'Multilingual, code-switching (Nova-3)' },
        { value: 'detect', label: 'Detect one language automatically' },
        { value: 'en', label: 'English' },
        { value: 'en-IN', label: 'English (India)' },
        { value: 'hi', label: 'Hindi' },
        { value: 'ml', label: 'Malayalam' },
        { value: 'ta', label: 'Tamil' },
        { value: 'te', label: 'Telugu' },
        { value: 'bn', label: 'Bengali' },
        { value: 'mr', label: 'Marathi' },
        { value: 'es', label: 'Spanish' },
        { value: 'fr', label: 'French' },
        { value: 'de', label: 'German' },
      ],
    },
    {
      configKey: 'deepgramKeyterms',
      label: 'Key terms (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon to recognise more reliably (Nova-3).',
    },
    {
      configKey: 'deepgramRegion',
      label: 'Region',
      type: 'select',
      defaultValue: 'us',
      hint: 'EU keeps audio in the European Union.',
      choices: [
        { value: 'us', label: 'Global (api.deepgram.com)' },
        { value: 'eu', label: 'European Union (api.eu.deepgram.com)' },
      ],
    },
  ],
  guide: [
    { text: 'Go to the Deepgram console', url: 'https://console.deepgram.com/' },
    { text: 'Sign up (includes free credit) and open API Keys' },
    { text: 'Create a key with Member permissions and paste it here' },
  ],
  models: [
    { id: 'nova-3', name: 'Nova-3', badge: 'Default', description: 'Most accurate Deepgram model; multilingual code-switching in 55 languages.' },
    { id: 'nova-3-medical', name: 'Nova-3 Medical', badge: 'Medical', description: 'Nova-3 tuned for clinical vocabulary (English).' },
  ],
  olderModels: [
    { id: 'nova-2', name: 'Nova-2', badge: 'Previous', description: 'Previous generation; covers a few languages Nova-3 lacks.' },
    { id: 'nova-2-meeting', name: 'Nova-2 Meeting', badge: 'Meetings', description: 'Nova-2 tuned for conference-room audio (English).' },
  ],
  defaultModel: 'nova-3',
  capabilities: { diarization: true, languages: ['multi', 'en', 'hi', 'ml', 'ta', 'te'] },
  transcribe,
  test,
  _internals: { parseDeepgram, buildQuery },
};

export default provider;
