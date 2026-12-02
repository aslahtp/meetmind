import type { LLMGenerateArgs, LLMProvider, ProviderDeps, ProviderTestArgs } from '../../shared';

// @google/genai's type declarations are ESM; the main process is CommonJS and loads its CJS build.
import type { GenerateContentConfig, GenerateContentResponse, ThinkingLevel } from '@google/genai' with { 'resolution-mode': 'require' };

type GeminiSdk = typeof import('@google/genai', { with: { 'resolution-mode': 'require' } });

// Google's Gen AI SDK (@google/genai), loaded on first use; tests pass a stand-in as `deps.sdk`.
function loadSdk(deps: ProviderDeps): GeminiSdk {
  return (deps.sdk as GeminiSdk | undefined) || (require('@google/genai') as GeminiSdk);
}

// @google/genai 3.x defaults to `v1`, while `-latest` rolling aliases and preview/thinkingLevel
// features live on `v1beta`.
const GEMINI_HTTP_OPTIONS = { apiVersion: 'v1beta' };

type ThinkingChoice = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

const THINKING_TO_ENUM: Record<ThinkingChoice, string> = {
  minimal: 'MINIMAL',
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
  xhigh: 'XHIGH',
};

function allowedThinkingLevels(model: string): ThinkingChoice[] | null {
  if (model === 'gemini-4-hydrogen' || model === 'gemini-4-neon') {
    return ['low', 'medium', 'high', 'xhigh'];
  }
  if (model === 'gemini-3.5-flash-lite') {
    return ['minimal', 'low', 'medium', 'high'];
  }
  if (
    model === 'gemini-4-argon'
    || model === 'gemini-4-carbon'
    || model === 'gemini-3.8-flash'
    || model === 'gemini-3.7-flash'
    || model === 'gemini-3.1-pro-preview'
    || /^gemini-(?:3|4)[.-]/.test(model)
  ) {
    return ['low', 'medium', 'high'];
  }
  if (model.endsWith('-latest')) {
    return ['low', 'medium', 'high'];
  }
  return null;
}

/**
 * Resolve and clamp `thinkingLevel` safely per Gemini model family:
 * - On Gemini 4 Hydrogen/Neon (which default to HIGH), `auto` uses MEDIUM for fast meeting notes.
 * - On `-latest` aliases and legacy/unknown custom models, `auto` omits thinkingLevel so upstream swaps don't break.
 * - Explicit levels are clamped to what the target model supports (e.g. Gemini 4 rejects `minimal`).
 */
function resolveGeminiThinkingLevel(model: string, requested: unknown): ThinkingLevel | undefined {
  const allowed = allowedThinkingLevels(model);
  if (!allowed) return undefined;

  const raw = typeof requested === 'string' ? requested.trim().toLowerCase() : '';
  if (!raw || raw === 'auto') {
    if (model === 'gemini-4-hydrogen' || model === 'gemini-4-neon') {
      return THINKING_TO_ENUM.medium as ThinkingLevel;
    }
    return undefined;
  }

  let level = raw as ThinkingChoice;
  if (!THINKING_TO_ENUM[level]) return undefined;
  if (!allowed.includes(level)) {
    if (level === 'minimal' && allowed.includes('low')) level = 'low';
    else if (level === 'xhigh' && allowed.includes('high')) level = 'high';
    else return undefined;
  }
  return THINKING_TO_ENUM[level] as ThinkingLevel;
}

// Why a response carried no text: a blocked prompt, or the reason generation stopped.
function noTextReason(response: GenerateContentResponse | undefined) {
  return response?.promptFeedback?.blockReason || response?.candidates?.[0]?.finishReason || '';
}

// The SDK puts Google's JSON error body in the message (nested once more while streaming). Unwrap
// it into the "<label> error (status): detail" form the other providers use (providers/shared/http.ts).
function readableError(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  let detail = err.message;
  let status = (err as { status?: unknown }).status;
  for (let depth = 0; depth < 3; depth++) {
    let inner: { message?: unknown; code?: unknown } | undefined;
    try { inner = (JSON.parse(detail) as { error?: typeof inner }).error; } catch { break; }
    if (typeof inner?.message !== 'string') break;
    detail = inner.message;
    if (typeof status !== 'number' && typeof inner.code === 'number') status = inner.code;
  }
  if (detail === err.message) return err;
  const readable: Error & { status?: number } = new Error(`Gemini API error${typeof status === 'number' ? ` (${status})` : ''}: ${detail}`);
  if (typeof status === 'number') readable.status = status;
  return readable;
}

async function generate({ systemPrompt, userPrompt, model, config, json, onText }: LLMGenerateArgs, deps: ProviderDeps = {}) {
  const apiKey = config.geminiApiKey;
  if (!apiKey) throw new Error('Gemini API key is required');

  const { GoogleGenAI } = loadSdk(deps);
  const ai = new GoogleGenAI({ apiKey, httpOptions: GEMINI_HTTP_OPTIONS });
  const thinkingLevel = resolveGeminiThinkingLevel(model, config.geminiThinkingLevel);
  const requestConfig: GenerateContentConfig = {
    systemInstruction: systemPrompt,
    ...(json ? { responseMimeType: 'application/json' } : {}),
    ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
  };

  let text = '';
  let last: GenerateContentResponse | undefined;
  try {
    const stream = await ai.models.generateContentStream({
      model,
      contents: userPrompt,
      config: requestConfig,
    });
    for await (const chunk of stream) {
      last = chunk;
      const delta = chunk.text ?? '';
      text += delta;
      if (delta) onText?.(delta);
    }
  } catch (err) {
    throw readableError(err);
  }
  // An empty answer (e.g. a blocked prompt) is an error, so the fallback model can take over.
  if (!text.trim()) {
    const reason = noTextReason(last);
    throw new Error(`Gemini returned no text${reason ? ` (${reason})` : ''}`);
  }
  return text.trim();
}

async function test({ config, model }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.geminiApiKey;
  if (!apiKey) throw new Error('Gemini API key is required');

  const { GoogleGenAI } = loadSdk(deps);
  const ai = new GoogleGenAI({ apiKey, httpOptions: GEMINI_HTTP_OPTIONS });
  const testThinking = !model.endsWith('-latest') ? resolveGeminiThinkingLevel(model, 'low') : undefined;
  let result: GenerateContentResponse;
  try {
    result = await ai.models.generateContent({
      model,
      contents: 'Reply with "OK" only.',
      ...(testThinking ? { config: { thinkingConfig: { thinkingLevel: testThinking } } } : {}),
    });
  } catch (err) {
    throw readableError(err);
  }
  if (!result.text) throw new Error('No response from Gemini API');
}

const provider: LLMProvider = {
  id: 'gemini',
  name: 'Google Gemini',
  badge: 'Gemini 4',
  icon: 'gemini',
  pricing: 'Free tier available, then pay-per-token',
  description: 'Fast, high-quality structured generation with a 1M-token context window.',
  credentials: [
    {
      configKey: 'geminiApiKey',
      label: 'Google Gemini API key',
      type: 'password',
      placeholder: 'AIzaSy...',
      link: { href: 'https://aistudio.google.com/app/apikey', label: 'Get API key' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'geminiThinkingLevel',
      label: 'Thinking level',
      type: 'select',
      defaultValue: 'auto',
      hint: 'Auto uses balanced medium thinking on Gemini 4 Hydrogen/Neon and keeps rolling -latest aliases at Google defaults.',
      choices: [
        { value: 'auto', label: 'Auto (recommended for notes)' },
        { value: 'low', label: 'Low (fastest)' },
        { value: 'medium', label: 'Medium (balanced)' },
        { value: 'high', label: 'High (deep reasoning)' },
        { value: 'xhigh', label: 'XHigh (Hydrogen / Neon only)' },
      ],
    },
  ],
  guide: [
    { text: 'Go to Google AI Studio', url: 'https://aistudio.google.com/app/apikey' },
    { text: 'Click "Get API Key" → "Create API Key"' },
    { text: 'Copy the key and paste it into the Gemini API key field' },
  ],
  models: [
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', badge: 'Default', description: 'Newest fast, high-intelligence daily driver with a 1M context window and tunable thinking.' },
    { id: 'gemini-4-argon', name: 'Gemini 4 Argon', badge: 'Reasoning', description: 'Efficient Gemini 4 reasoning model with faster responses and lower token spend than Carbon.' },
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', badge: 'Frontier', description: 'Frontier intelligence built for fast end-to-end completion on complex meetings.' },
    { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', badge: 'Flagship', description: "Google's strongest Gemini 4 reasoning model for deep technical and strategic discussions." },
  ],
  olderModels: [
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', badge: '3.x Flash', description: 'Previous default workhorse Flash model (1M context, 65K output).' },
    { id: 'gemini-3.7-flash', name: 'Gemini 3.7 Flash', badge: '3.x Flash', description: 'Reliable previous-generation Flash model.' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', badge: 'Lite', description: 'Lightweight and ultra-fast. Lowest cost for short meetings.' },
    { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', badge: '3.x Pro', description: 'Previous-generation Pro preview model.' },
  ],
  // Google's auto-updating aliases: each always points at the newest release of its family (requires v1beta).
  latestModels: [
    { id: 'gemini-flash-latest', name: 'Gemini Flash Latest', badge: 'Flash', description: 'Always the newest Flash model (served via v1beta). Google swaps it on each release, so notes can change without a MeetMind update.' },
    { id: 'gemini-flash-lite-latest', name: 'Gemini Flash Lite Latest', badge: 'Lite', description: 'Always the newest Flash Lite model (served via v1beta). Fastest and cheapest, for short meetings.' },
    { id: 'gemini-pro-latest', name: 'Gemini Pro Latest', badge: 'Pro', description: 'Always the newest Pro model (served via v1beta). Most capable, for long or technical meetings.' },
  ],
  defaultModel: 'gemini-4-hydrogen',
  allowCustomModel: true,
  // Retired model IDs saved in older configs, mapped to their replacements.
  _deprecatedModels: {
    'gemini-1.5-flash': 'gemini-3.5-flash-lite',
    'gemini-1.5-pro': 'gemini-3.5-flash-lite',
    'gemini-2.0-flash': 'gemini-3.5-flash-lite',
    'gemini-2.0-flash-thinking-exp': 'gemini-3.5-flash-lite',
    'gemini-2.5-flash': 'gemini-3.5-flash-lite',
    'gemini-2.5-pro': 'gemini-3.8-flash',
    'gemini-3.1-flash-lite-preview': 'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite': 'gemini-3.5-flash-lite',
    'gemini-3-flash-preview': 'gemini-3.8-flash',
    'gemini-3-pro-preview': 'gemini-3.8-flash',
    'gemini-3.6-flash': 'gemini-3.8-flash',
    'gemini-3.5-flash': 'gemini-3.8-flash',
  },
  generate,
  test,
};

export default provider;
