import type { STTProvider, STTTranscribeArgs, ProviderDeps, ProviderTestArgs, Config } from '../../shared';
import fs from 'fs';
import { fetchJson } from '../shared/http';
import { transcribeInChunks, type ChunkSegment } from '../shared/chunked-stt';
import { parseTerms } from '../shared/terms';

// Azure AI Speech fast transcription: synchronous multipart (audio + JSON definition) with
// diarization and language identification across the listed locales. A request is limited to
// 2 hours / 250 MB, so recordings are sent in 100-minute windows (about 190 MB).

const API_VERSION = '2025-10-15';
const CHUNK_SECONDS = 100 * 60;
const OVERLAP_SECONDS = 2;
const MAI_MODEL = 'mai-transcribe-2';

function region(config: Partial<Config>) {
  const r = String(config.azureSpeechRegion || '').trim().toLowerCase();
  if (!r) throw new Error('Azure Speech region is required (for example "centralindia" or "eastus")');
  if (!/^[a-z0-9]+$/.test(r)) throw new Error(`"${r}" is not an Azure region name (for example "centralindia")`);
  return r;
}

function keyHeader(apiKey: string) {
  return { 'Ocp-Apim-Subscription-Key': apiKey.trim() };
}

/** The `definition` part of the request. */
function buildDefinition(model: string, config: Partial<Config>) {
  const locales = String(config.azureSpeechLocales || '').split(',').map((l) => l.trim()).filter(Boolean);
  const def: Record<string, unknown> = {
    diarization: { enabled: true, maxSpeakers: 10 },
    profanityFilterMode: 'None',
  };
  if (model === MAI_MODEL) {
    // MAI-Transcribe detects languages (including Hinglish code-switching) on its own.
    def.enhancedMode = { enabled: true, model: 'MAI-Transcribe-2' };
  } else {
    def.locales = locales.length ? locales : ['en-IN', 'hi-IN'];
  }
  const phrases = parseTerms(config.azureSpeechPhrases, 500);
  if (phrases.length) def.phraseList = { phrases };
  return def;
}

interface FastTranscription {
  combinedPhrases?: Array<{ text?: string }>;
  phrases?: Array<{ speaker?: number; offsetMilliseconds?: number; durationMilliseconds?: number; text?: string }>;
}

function parseAzure(input: unknown, chunk: { start: number; end: number; index: number }): ChunkSegment[] {
  const res = input as FastTranscription | null;
  const segments: ChunkSegment[] = [];
  for (const p of res?.phrases || []) {
    const text = String(p.text || '').trim();
    if (!text) continue;
    const start = (Number(p.offsetMilliseconds) || 0) / 1000 + chunk.start;
    const label = p.speaker != null ? `Speaker ${p.speaker}` : 'Speaker 1';
    segments.push({
      speaker: chunk.index > 0 ? `${label} (part ${chunk.index + 1})` : label,
      text,
      startTime: start,
      endTime: start + (Number(p.durationMilliseconds) || 0) / 1000,
    });
  }
  const combined = res?.combinedPhrases?.map((c) => c.text || '').join(' ').trim();
  if (!segments.length && combined) {
    segments.push({ speaker: 'Speaker 1', text: combined, startTime: chunk.start, endTime: chunk.end });
  }
  return segments;
}

async function transcribe({ wavPath, model, config, onProgress }: STTTranscribeArgs, deps: ProviderDeps = {}) {
  const apiKey = config.azureSpeechKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Azure Speech key is required for transcription');
  if (!fs.existsSync(wavPath)) throw new Error(`Audio file not found: ${wavPath}`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const url = `https://${region(config)}.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=${API_VERSION}`;
  const definition = JSON.stringify(buildDefinition(model, config));

  const segments = await transcribeInChunks({
    wavPath,
    label: `Azure Speech (${model})`,
    chunkSeconds: CHUNK_SECONDS,
    overlapSeconds: OVERLAP_SECONDS,
    request: (audio) => {
      const form = new FormData();
      form.append('audio', new Blob([audio], { type: 'audio/wav' }), 'audio.wav');
      form.append('definition', definition);
      return fetchJson(url, { method: 'POST', headers: keyHeader(apiKey), body: form }, { label: 'Azure Speech', fetchImpl });
    },
    parse: parseAzure,
    onProgress,
    deps,
  });
  if (!segments.length) throw new Error('No speech detected in the recording (Azure returned an empty transcript).');
  return segments;
}

async function test({ config }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.azureSpeechKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Azure Speech key is required');
  // Exchanging the key for a short-lived token is the cheapest call that checks key + region.
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const res = await fetchImpl(`https://${region(config)}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
    method: 'POST',
    headers: { ...keyHeader(apiKey), 'Content-Length': '0' },
  });
  if (!res.ok) {
    const hint = res.status === 401 ? ' Check that the key belongs to a Speech resource in this region.' : '';
    throw new Error(`Azure Speech rejected the key (${res.status}).${hint}`);
  }
}

const provider: STTProvider = {
  id: 'azure',
  name: 'Azure AI Speech',
  badge: 'Fast transcription',
  icon: 'azure',
  group: 'cloud',
  pricing: 'Free 5 hours/month (F0), then about $0.36/hour',
  description:
    "Microsoft's speech service with speaker labels and Indian-English, Hindi, Malayalam, Tamil and Telugu locales. Choose the region your Speech resource is in.",
  credentials: [
    {
      configKey: 'azureSpeechKey',
      label: 'Speech resource key',
      type: 'password',
      placeholder: 'Key 1 or Key 2',
      link: { href: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices', label: 'Azure portal' },
      required: true,
    },
    {
      configKey: 'azureSpeechRegion',
      label: 'Region',
      type: 'text',
      placeholder: 'centralindia',
      hint: 'The "Location/Region" on the resource\'s Keys and Endpoint page, e.g. centralindia, eastus, westeurope.',
      required: true,
    },
  ],
  options: [
    {
      configKey: 'azureSpeechLocales',
      label: 'Spoken languages',
      type: 'select',
      defaultValue: 'en-IN,hi-IN',
      hint: 'With several locales, Azure identifies the language of each part (fast transcription model).',
      choices: [
        { value: 'en-IN,hi-IN', label: 'English (India) + Hindi' },
        { value: 'en-IN,ml-IN', label: 'English (India) + Malayalam' },
        { value: 'en-IN,ta-IN', label: 'English (India) + Tamil' },
        { value: 'en-IN,te-IN', label: 'English (India) + Telugu' },
        { value: 'en-IN', label: 'English (India)' },
        { value: 'en-US', label: 'English (US)' },
        { value: 'en-GB', label: 'English (UK)' },
        { value: 'hi-IN', label: 'Hindi' },
        { value: 'ml-IN', label: 'Malayalam' },
        { value: 'ta-IN', label: 'Tamil' },
        { value: 'te-IN', label: 'Telugu' },
        { value: 'en-US,es-ES,fr-FR,de-DE', label: 'English, Spanish, French, German' },
      ],
    },
    {
      configKey: 'azureSpeechPhrases',
      label: 'Phrase list (optional)',
      type: 'text',
      placeholder: 'e.g. MeetMind, Kubernetes, Priya',
      hint: 'Comma-separated names and jargon to recognise more reliably.',
    },
  ],
  guide: [
    { text: 'Create a Speech resource in the Azure portal', url: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices' },
    { text: 'Open the resource, then Keys and Endpoint' },
    { text: 'Copy Key 1 and the Location/Region into the fields above' },
  ],
  models: [
    { id: 'fast', name: 'Fast transcription', badge: 'Default', description: 'Standard Azure speech model with language identification across the chosen locales.' },
    { id: MAI_MODEL, name: 'MAI-Transcribe 2', badge: 'Preview', description: 'LLM-based model that detects languages itself and handles Hinglish code-switching.' },
  ],
  defaultModel: 'fast',
  capabilities: { diarization: true, languages: ['en', 'hi', 'ml', 'ta', 'te'] },
  transcribe,
  test,
  _internals: { parseAzure, buildDefinition },
};

export default provider;
