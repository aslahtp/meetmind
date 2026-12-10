import type { LLMGenerateArgs, LLMProvider, ProviderDeps, ProviderTestArgs } from '../../shared';
import { fetchJson, httpError, type HttpError } from '../shared/http';
import { readEvents } from '../shared/sse';

const CLAUDE_BASE = 'https://api.anthropic.com/v1';
const ANTHROPIC_VERSION = '2023-06-01';
const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// Claude 5.x, Sonnet 4.6 and Opus 4.7/4.8 support 128K output tokens (shared with thinking);
// 4.5 supports 64K; legacy 3.x caps at 8K.
function maxOutputTokensForModel(model: string): number {
  if (/^claude-(?:sonnet|opus|haiku|fable|mythos)-5-/.test(model)) return 128000;
  if (/^claude-(?:sonnet-4-6|opus-4-[78])/.test(model)) return 128000;
  if (/^claude-(?:3-|instant-)/.test(model)) return 8192;
  return 64000;
}

// Claude 4.x and 5.x models deprecate/reject `temperature`. Only send it for 3.x and earlier.
function supportsTemperature(model: string) {
  const match = /^claude-(?:instant-|sonnet-|opus-|haiku-|fable-|)(\d+)/.exec(model);
  if (!match) return false; // unknown model (or mythos) — omit to be safe
  return parseInt(match[1], 10) <= 3;
}

function supportsEffort(model: string): boolean {
  return /^claude-(?:sonnet|opus|haiku|fable|mythos)-5-/.test(model)
    || /^claude-(?:sonnet-4-6|opus-4-[78])/.test(model);
}

function resolveEffort(model: string, rawEffort: unknown): string | undefined {
  if (!supportsEffort(model)) return undefined;
  const effort = typeof rawEffort === 'string' ? rawEffort.trim().toLowerCase() : '';
  if (!effort || effort === 'auto' || !VALID_EFFORTS.has(effort)) return undefined;
  return effort;
}

function headers(apiKey: string) {
  return {
    'x-api-key': apiKey.trim(),
    'anthropic-version': ANTHROPIC_VERSION,
    'content-type': 'application/json',
  };
}

function friendlyError(thrown: unknown) {
  const err = thrown as HttpError;
  if (err.status === 429) {
    const wrapped: HttpError = new Error(
      `Anthropic rate-limited the request (429): you have exceeded your rate limit. ` +
      'Try a smaller model, wait and retry, or configure a fallback provider. ' +
      `(${err.message})`
    );
    wrapped.status = 429;
    return wrapped;
  }
  if (err.status === 413) {
    const wrapped: HttpError = new Error(
      `Anthropic rejected the request (413): the transcript is too large for this model's context. ` +
      'Try a model with a larger context window or configure a fallback provider. ' +
      `(${err.message})`
    );
    wrapped.status = 413;
    return wrapped;
  }
  if (err.status === 529) {
    const wrapped: HttpError = new Error(
      'Anthropic is temporarily overloaded (529). Wait and retry, or configure a fallback provider. ' +
      `(${err.message})`
    );
    wrapped.status = 529;
    return wrapped;
  }
  return thrown;
}

/** The fields of a Messages stream event that are read here. */
interface ClaudeStreamEvent {
  type?: string;
  index?: number;
  content_block?: { type?: string; text?: string };
  delta?: {
    text?: string;
    stop_reason?: string | null;
    stop_details?: { explanation?: string; category?: string } | null;
  };
  error?: { type?: string; message?: string };
}

/**
 * Stream a Messages request and return { text, stopReason, stopDetails }.
 * Only `text` blocks are collected (and passed to `onText` as they arrive);
 * Claude 5.x `thinking` blocks are skipped.
 */
async function streamMessage(
  apiKey: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
  onText?: (delta: string) => void
) {
  const res = await fetchImpl(`${CLAUDE_BASE}/messages`, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({ ...body, stream: true }),
  });
  if (!res.ok) throw httpError(res, await res.text(), 'Anthropic');

  const textBlocks = new Set<number | undefined>();
  let text = '';
  let stopReason: string | null | undefined = null;
  let stopDetails: { explanation?: string; category?: string } | null | undefined = null;
  for await (const event of readEvents<ClaudeStreamEvent>(res.body!)) {
    if (event.type === 'content_block_start' && event.content_block?.type === 'text') {
      textBlocks.add(event.index);
      const delta = event.content_block.text || '';
      text += delta;
      if (delta) onText?.(delta);
    } else if (event.type === 'content_block_delta' && textBlocks.has(event.index)) {
      const delta = event.delta?.text || '';
      text += delta;
      if (delta) onText?.(delta);
    } else if (event.type === 'message_delta') {
      stopReason = event.delta?.stop_reason ?? stopReason;
      stopDetails = event.delta?.stop_details ?? stopDetails;
    } else if (event.type === 'error') {
      // Errors after the 200 arrive in the stream; map them like HTTP errors.
      const err: HttpError = new Error(`Anthropic error (stream): ${event.error?.message || event.error?.type || 'unknown'}`);
      if (event.error?.type === 'overloaded_error') err.status = 529;
      if (event.error?.type === 'rate_limit_error') err.status = 429;
      throw err;
    }
  }
  return { text, stopReason, stopDetails };
}

async function generate({ systemPrompt, userPrompt, model, config, onText }: LLMGenerateArgs, deps: ProviderDeps = {}) {
  const apiKey = config.claudeApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Anthropic API key is required');

  const maxTokens = maxOutputTokensForModel(model);
  const effort = resolveEffort(model, config.claudeEffort);
  const body = {
    model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
    ...(supportsTemperature(model) ? { temperature: 0.3 } : {}),
    ...(effort ? { output_config: { effort } } : {}),
  };

  try {
    const { text, stopReason, stopDetails } = await streamMessage(
      apiKey,
      body,
      deps.fetchImpl || globalThis.fetch,
      onText
    );
    // Throw rather than return partial notes, so the fallback provider gets a turn.
    if (stopReason === 'max_tokens') {
      throw new Error(
        `Anthropic stopped at the ${maxTokens}-token output limit before finishing the notes. ` +
        'Try a lower effort setting or Haiku, or configure a fallback provider.'
      );
    }
    if (stopReason === 'refusal') {
      const reason = stopDetails?.explanation || stopDetails?.category || 'no reason given';
      throw new Error(`Anthropic declined to write notes for this transcript (${reason}).`);
    }
    if (!text.trim()) throw new Error('No response from Anthropic API');
    return text.trim();
  } catch (err) {
    throw friendlyError(err);
  }
}

async function test({ config, model }: ProviderTestArgs, deps: ProviderDeps = {}) {
  const apiKey = config.claudeApiKey;
  if (!apiKey || !apiKey.trim()) throw new Error('Anthropic API key is required');

  try {
    await fetchJson(
      `${CLAUDE_BASE}/messages`,
      {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({
          model,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'Reply with "OK" only.' }],
        }),
      },
      { label: 'Anthropic', fetchImpl: deps.fetchImpl || globalThis.fetch }
    );
  } catch (err) {
    throw friendlyError(err);
  }
}

const provider: LLMProvider = {
  id: 'claude',
  name: 'Anthropic Claude',
  badge: 'Claude 5',
  icon: 'claude',
  group: 'frontier',
  pricing: 'Pay-per-token, no free tier',
  description:
    "Anthropic's Claude models excel at long-context reasoning and nuanced summarisation. Claude Sonnet 5.5 offers the best balance of quality and speed for meeting notes.",
  credentials: [
    {
      configKey: 'claudeApiKey',
      label: 'Anthropic API key',
      type: 'password',
      placeholder: 'sk-ant-...',
      link: { href: 'https://console.anthropic.com/settings/keys', label: 'Anthropic console' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'claudeEffort',
      label: 'Reasoning effort',
      type: 'select',
      defaultValue: 'auto',
      hint: 'Controls adaptive thinking depth on Claude 5.x, Sonnet 4.6, and Opus 4.7 (Auto lets the model decide).',
      choices: [
        { value: 'auto', label: 'Auto (model default)' },
        { value: 'low', label: 'Low (fastest)' },
        { value: 'medium', label: 'Medium (balanced)' },
        { value: 'high', label: 'High (thorough)' },
        { value: 'xhigh', label: 'XHigh (deepest reasoning)' },
      ],
    },
  ],
  guide: [
    { text: 'Go to the Anthropic Console', url: 'https://console.anthropic.com/settings/keys' },
    { text: "Sign up / log in and click 'Generate Key'" },
    { text: 'Paste the key into the Anthropic API key field' },
  ],
  models: [
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', badge: 'Default', description: 'Best balance of speed, quality and cost for meeting notes (1M context, 128K output).' },
    { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', badge: 'Flagship', description: "Anthropic's newest flagship reasoning model (30% faster than 5.1; 1M context)." },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', badge: 'Pro', description: 'Expert-level model for complex technical and knowledge-work discussions (1M context).' },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', badge: 'Fast', description: 'Fastest and most cost-efficient Claude 5 model (1M context, 128K output).' },
  ],
  olderModels: [
    { id: 'claude-fable-5-1', name: 'Claude Fable 5.1', badge: '5.1 Legacy', description: 'Previous Fable 5 flagship model.' },
    { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', badge: '4.x', description: 'Previous-generation Sonnet model (1M context, 128K output).' },
    { id: 'claude-opus-4-7', name: 'Claude Opus 4.7', badge: '4.x', description: 'Previous-generation Opus model (1M context, 128K output).' },
    { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5', badge: '4.x Fast', description: 'Previous-generation Haiku model (200K context, 64K output).' },
  ],
  defaultModel: 'claude-sonnet-5-5',
  allowCustomModel: true,
  // Retired model IDs saved in older configs, mapped to their replacements.
  _deprecatedModels: {
    'claude-sonnet-4-5': 'claude-sonnet-5-5',
    'claude-sonnet-4-5-20250929': 'claude-sonnet-5-5',
    'claude-sonnet-4': 'claude-sonnet-4-6',
    'claude-sonnet-4-20250514': 'claude-sonnet-4-6',
    'claude-opus-4-5': 'claude-opus-5-5',
    'claude-opus-4-1': 'claude-opus-5-5',
    'claude-opus-4': 'claude-opus-4-7',
    'claude-opus-4-20250514': 'claude-opus-4-7',
    'claude-haiku-3-5': 'claude-haiku-5-5',
    'claude-3-5-haiku-20241022': 'claude-haiku-5-5',
  },
  generate,
  test,
};

export default provider;
