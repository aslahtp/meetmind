import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs, Config } from '../../shared';
import fs from 'fs';
import * as logger from '../shared/log';
import { fetchJson } from '../shared/http';
import { pollUntil } from '../shared/poll';
import { parseTerms } from '../shared/terms';
import { wordsToSegments } from '../shared/words-to-segments';

// Rev.ai asynchronous API: submit a job (multipart media + JSON options), poll until it is
// `transcribed`, then fetch the JSON transcript of speaker "monologues".

const HOSTS: Record<string, string> = {
  us: 'https://api.rev.ai/speechtotext/v1',
  eu: 'https://ec1.api.rev.ai/speechtotext/v1',
};

function host(config: Partial<Config>) {
  return HOSTS[String(config.revaiRegion || '').trim()] || HOSTS.us;
}

function authHeaders(apiKey: string) {
  return { Authorization: `Bearer ${apiKey.trim()}` };
}

function buildOptions(config: Partial<Config>) {
  const options: Record<string, unknown> = { language: String(config.revaiLanguage || '').trim() || 'en' };
  const phrases = parseTerms(config.revaiVocab, 1000);
  if (phrases.length) options.custom_vocabularies = [{ phrases }];
  return options;
}

interface RevTranscript {
  monologues?: Array<{
    speaker?: number;
    elements?: Array<{ type?: string; value?: string; ts?: number; end_ts?: number }>;
  }>;
}

function parseRev(input: unknown) {
  const words = [];
  for (const m of (input as RevTranscript | null)?.monologues || []) {
    let lastEnd = 0;
    for (const el of m.elements || []) {
      if (el.type === 'text') {
        lastEnd = Number(el.end_ts) || lastEnd;
        words.push({ text: String(el.value || ''), start: Number(el.ts) || 0, end: lastEnd, speaker: m.speaker });
      } else if (el.type === 'punct' && String(el.value || '').trim()) {
        words.push({ text: String(el.value).trim(), start: lastEnd, end: lastEnd, speaker: m.speaker, punctuation: true });
      }
    }
  }
  return wordsToSegments(words);
}

async function transcribe({ wavPath, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.revaiApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Rev.ai access token is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const base = host(config);

  onProgress?.(0);
  const form = new FormData();
  form.append('media', new Blob([new Uint8Array(fs.readFileSync(wavPath))], { type: 'audio/wav' }), 'audio.wav');
  form.append('options', JSON.stringify(buildOptions(config)));
  const job = (await fetchJson(`${base}/jobs`, { method: 'POST', headers: authHeaders(apiKey), body: form }, {
    label: 'Rev.ai', fetchImpl,
  })) as { id?: string } | null;
  if (!job?.id) throw new Error('Rev.ai did not return a job ID');
  const jobId = job.id;
  logger.info('Rev.ai job created', { jobId });
  onProgress?.(0.2);

  await pollUntil(async () => {
    const res = (await fetchJson(`${base}/jobs/${encodeURIComponent(jobId)}`, { headers: authHeaders(apiKey) }, {
      label: 'Rev.ai', fetchImpl,
    })) as { status?: string; failure_detail?: string; failure?: string } | null;
    if (res?.status === 'transcribed') return true;
    if (res?.status === 'failed') throw new Error(`Rev.ai could not transcribe the recording: ${res.failure_detail || res.failure || 'unknown error'}`);
    return undefined;
  }, { label: 'Rev.ai', intervalMs: 5000, sleepImpl: deps.sleepImpl, onTick: (f) => onProgress?.(0.2 + f * 0.7) });

  const transcript = await fetchJson(`${base}/jobs/${encodeURIComponent(jobId)}/transcript`, {
    headers: { ...authHeaders(apiKey), Accept: 'application/vnd.rev.transcript.v1.0+json' },
  }, { label: 'Rev.ai', fetchImpl });
  onProgress?.(1);
  const segments = parseRev(transcript);
  if (!segments.length) throw new Error('No speech detected in the recording (Rev.ai returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.revaiApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Rev.ai access token is required');
  await fetchJson(`${host(config)}/account`, { headers: authHeaders(apiKey) }, {
    label: 'Rev.ai',
    fetchImpl: deps.fetchImpl || globalThis.fetch,
  });
}

const provider: STTProvider = {
  id: 'revai',
  name: 'Rev.ai',
  badge: 'Reverb',
  icon: 'revai',
  group: 'specialist',
  pricing: 'Free trial minutes, then $0.20/hour (English), $0.30/hour (other languages)',
  description:
    "Rev's Reverb model, trained on millions of hours of human-verified transcripts. Very strong on English, with speaker labels; 58+ languages, without code-switching.",
  credentials: [
    {
      configKey: 'revaiApiKey',
      label: 'Rev.ai access token',
      type: 'password',
      placeholder: 'Your Rev.ai access token',
      link: { href: 'https://www.rev.ai/access-token', label: 'Rev.ai access token' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'revaiLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: 'en',
      hint: 'Rev.ai transcribes one language per recording.',
      choices: [
        { value: 'en', label: 'English' },
        { value: 'hi', label: 'Hindi' },
        { value: 'ta', label: 'Tamil' },
        { value: 'te', label: 'Telugu' },
        { value: 'es', label: 'Spanish' },
        { value: 'fr', label: 'French' },
        { value: 'de', label: 'German' },
      ],
    },
    {
      configKey: 'revaiVocab',
      label: 'Custom vocabulary (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon.',
    },
    {
      configKey: 'revaiRegion',
      label: 'Region',
      type: 'select',
      defaultValue: 'us',
      hint: 'EU processes audio in Frankfurt and needs a key from the EU deployment.',
      choices: [
        { value: 'us', label: 'United States' },
        { value: 'eu', label: 'European Union' },
      ],
    },
  ],
  guide: [
    { text: 'Go to Rev.ai', url: 'https://www.rev.ai/access-token' },
    { text: 'Sign up, open Settings and generate an access token' },
    { text: 'Paste the token into the Rev.ai access token field' },
  ],
  models: [
    { id: 'machine', name: 'Reverb', badge: 'Default', description: "Rev's ASR model with speaker diarization." },
  ],
  defaultModel: 'machine',
  capabilities: { diarization: true, languages: ['en', 'hi', 'ta', 'te'] },
  transcribe,
  test,
  _internals: { parseRev, buildOptions },
};

export default provider;
