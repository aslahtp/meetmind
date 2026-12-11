import type { TranscribeParams } from 'assemblyai';
import type { STTProvider, TranscriptSegment } from '../../shared';
import fs from 'fs';
import { httpsGet } from '../shared/http';
import { getWavDurationSeconds } from '../shared/wav';

// The SDK's types lag the API: `language_codes` is accepted by the service but not declared.
type RequestOptions = TranscribeParams & { language_codes?: string[] };

const MODEL_STT_3_7 = 'assemblyai-stt-3-7';
const MODEL_UNIVERSAL_3_5 = 'universal-3-5-pro';
const MODEL_UNIVERSAL_2 = 'universal-2';

function parseKeyterms(raw: unknown, maxTerms: number, maxLength?: number): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    let term = part.trim();
    if (!term) continue;
    if (maxLength && term.length > maxLength) term = term.slice(0, maxLength).trim();
    if (!term || seen.has(term)) continue;
    seen.add(term);
    out.push(term);
    if (out.length >= maxTerms) break;
  }
  return out;
}

/**
 * Request options for a transcription. AssemblyAI-STT-3.7 (and legacy Universal-3.5 Pro)
 * detects the language itself and code-switches across its supported languages, falling
 * back to Universal-2 for any other language. Universal-2 covers 99 languages directly.
 */
function requestOptions({
  wavPath,
  model,
  prompt,
  keyterms,
  language,
}: {
  wavPath: string;
  model: string;
  prompt?: unknown;
  keyterms?: unknown;
  language?: unknown;
}) {
  const options: RequestOptions = { audio: wavPath, speaker_labels: true };
  if (model === MODEL_UNIVERSAL_2) {
    options.speech_models = [MODEL_UNIVERSAL_2];
  } else if (model === MODEL_UNIVERSAL_3_5) {
    options.speech_models = [MODEL_UNIVERSAL_3_5, MODEL_UNIVERSAL_2];
  } else {
    options.speech_models = [MODEL_STT_3_7, MODEL_UNIVERSAL_2];
  }

  const lang = typeof language === 'string' ? language.trim() : '';
  if (lang && lang !== 'auto') {
    const codes = lang.split(',').map((c) => c.trim()).filter(Boolean);
    if (codes.length > 1) options.language_codes = codes;
    else if (codes.length === 1) options.language_code = codes[0];
  } else {
    options.language_detection = true;
  }

  const terms = parseKeyterms(keyterms, model === MODEL_UNIVERSAL_2 ? 100 : 1000, model === MODEL_UNIVERSAL_2 ? 50 : undefined);
  if (terms.length > 0) options.keyterms_prompt = terms;

  const trimmedPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  // Universal-2 ignores/rejects `prompt`; Universal-3.5 Pro avoids combining `prompt` + `keyterms_prompt`.
  if (trimmedPrompt && model !== MODEL_UNIVERSAL_2 && !(model === MODEL_UNIVERSAL_3_5 && terms.length > 0)) {
    options.prompt = trimmedPrompt;
  }
  return options;
}

async function transcribeWithAssemblyAI(
  wavFilePath: string,
  apiKey: string | undefined,
  prompt: string | undefined,
  keyterms: string | undefined,
  language: string | undefined,
  model: string,
  onProgress?: (percent: number) => void
) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('AssemblyAI API key is required for transcription');
  }
  if (!fs.existsSync(wavFilePath)) {
    throw new Error(`Audio file not found: ${wavFilePath}`);
  }

  const { AssemblyAI } = require('assemblyai') as typeof import('assemblyai');
  const client = new AssemblyAI({ apiKey: apiKey.trim() });

  onProgress?.(0);

  const transcript = await client.transcripts.transcribe(
    requestOptions({ wavPath: wavFilePath, model, prompt, keyterms, language })
  );

  onProgress?.(1);

  const segments: TranscriptSegment[] = [];

  if (Array.isArray(transcript.utterances) && transcript.utterances.length > 0) {
    for (const utt of transcript.utterances) {
      const startSec = typeof utt.start === 'number' ? utt.start / 1000 : 0;
      const endSec = typeof utt.end === 'number' ? utt.end / 1000 : startSec;
      // AssemblyAI labels speakers "A", "B", …; store them as "Speaker A" like the other services.
      const speakerLabel = utt.speaker != null ? String(utt.speaker).trim() : '1';
      const speaker = /^([A-Z]|\d+)$/.test(speakerLabel) ? `Speaker ${speakerLabel}` : speakerLabel;

      segments.push({
        speaker,
        text: utt.text || '',
        startTime: startSec,
        endTime: endSec,
      });
    }
  } else if (transcript.text) {
    // Fallback: no utterances/speaker labels, but we still have text.
    segments.push({
      speaker: 'Speaker 1',
      text: transcript.text,
      startTime: 0,
      endTime: getWavDurationSeconds(wavFilePath) || 0,
    });
  }

  if (!segments.length) {
    throw new Error('No speech detected in the recording (AssemblyAI returned an empty transcript).');
  }

  return segments;
}

async function testAssemblyAI(apiKey: string | undefined) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('AssemblyAI API key is required');
  }
  const url = 'https://api.assemblyai.com/v2/account';
  const result = (await httpsGet(url, { Authorization: apiKey.trim() })) as { error?: string } | string | null;
  if (result && typeof result === 'object' && result.error) {
    throw new Error(result.error);
  }
}


const provider: STTProvider = {
  id: 'assemblyai',
  name: 'AssemblyAI',
  badge: 'STT 3.7',
  icon: 'assemblyai',
  group: 'specialist',
  pricing: 'Free tier available (100 hrs), then $0.37/hr',
  description:
    'Production-ready transcription with built-in speaker diarization and code-switching across 32 languages.',
  credentials: [
    {
      configKey: 'assemblyAiApiKey',
      label: 'AssemblyAI API key',
      type: 'password',
      placeholder: 'assemblyai_key_...',
      link: { href: 'https://www.assemblyai.com/dashboard', label: 'AssemblyAI dashboard' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'assemblyAiLanguage',
      label: 'Spoken language',
      type: 'select',
      defaultValue: 'auto',
      hint: 'Auto-detect works across all models; pick a language if you want to lock recognition.',
      choices: [
        { value: 'auto', label: 'Auto-detect (recommended)' },
        { value: 'en', label: 'English' },
        { value: 'en_us', label: 'English (US)' },
        { value: 'en_uk', label: 'English (UK)' },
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
      configKey: 'assemblyAiKeyterms',
      label: 'Key terms (optional)',
      type: 'text',
      placeholder: 'e.g. Kubernetes, MeetMind, Q4 roadmap, speaker names',
      hint: 'Comma-separated names, acronyms, or domain jargon sent as keyterms_prompt (up to 1,000 terms on STT 3.7; 100 on Universal-2).',
    },
    {
      configKey: 'assemblyAiPrompt',
      label: 'Context prompt (optional)',
      type: 'text',
      placeholder: 'e.g. Weekly engineering standup discussing cloud deployments and budgets',
      hint: 'Short description of what the meeting is about (used on STT 3.7 and Universal-3.5 Pro).',
    },
  ],
  guide: [
    { text: 'Go to the AssemblyAI Dashboard', url: 'https://www.assemblyai.com/dashboard/signup' },
    { text: 'Sign up and copy your API key from the dashboard home' },
    { text: 'Paste it into the AssemblyAI API key field' },
  ],
  models: [
    {
      id: MODEL_STT_3_7,
      name: 'AssemblyAI STT 3.7',
      badge: 'Default',
      description: 'Flagship model with upgraded diarization and native code-switching across 32 languages; other languages fall back to Universal-2 automatically.',
      suggested: {
        order: 1,
        name: 'AssemblyAI',
        badge: 'Free hours',
        description: 'Labels who is speaking and follows English mixed with Indian languages. Free hours when you sign up, then pay per hour.',
        pricing: 'Free signup hours, then $0.37/hour',
      },
    },
  ],
  olderModels: [
    { id: MODEL_UNIVERSAL_3_5, name: 'Universal-3.5 Pro', badge: 'Legacy', description: 'Previous-generation code-switching model across 18 languages (AssemblyAI routes unpinned traffic to STT 3.7).' },
    { id: MODEL_UNIVERSAL_2, name: 'Universal-2', badge: 'Older · 99 languages', description: 'Multilingual model covering 99 languages with broad global support.' },
  ],
  defaultModel: MODEL_STT_3_7,
  allowCustomModel: false,
  _deprecatedModels: {
    'universal-3-pro': MODEL_STT_3_7,
  },
  capabilities: { diarization: true, languages: ['en', 'ml'] },
  transcribe: ({ wavPath, model, config, onProgress }) =>
    transcribeWithAssemblyAI(
      wavPath,
      config.assemblyAiApiKey,
      config.assemblyAiPrompt,
      config.assemblyAiKeyterms,
      config.assemblyAiLanguage,
      model,
      onProgress
    ),
  test: ({ config }) => testAssemblyAI(config.assemblyAiApiKey),
  _requestOptions: requestOptions,
};

export default provider;
