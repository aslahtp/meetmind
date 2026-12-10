// Factory for note-generation providers that speak the OpenAI chat-completions protocol
// (OpenAI, xAI, Mistral, DeepSeek, Qwen, Kimi, GLM, MiniMax, OpenRouter, Together, Fireworks,
// LM Studio and any custom OpenAI-compatible server). Each provider module only declares its
// metadata, how to reach the API and the few request quirks it has; streaming, JSON mode,
// truncation checks, reasoning-text stripping and error mapping live here.

import type {
  Config,
  LLMGenerateArgs,
  LLMProvider,
  ListModelsArgs,
  ListedModel,
  ProviderDeps,
  ProviderDescriptor,
  ProviderTestArgs,
} from '../../shared';
import { fetchJson, httpError, type HttpError } from './http';
import { readEvents } from './sse';
import { createThinkFilter, stripThink } from './think';

type ProviderMetadata = ProviderDescriptor & Pick<LLMProvider, '_deprecatedModels'>;

/** Which output-limit parameter a provider takes, and the limit for a model (undefined: don't send one). */
export interface MaxTokensSpec {
  param: 'max_tokens' | 'max_completion_tokens';
  value: (model: string) => number | undefined;
}

export interface OpenAICompatSpec {
  /** Name used in error messages, e.g. "OpenAI". */
  label: string;
  /** Config key holding the API key. */
  apiKeyKey?: string;
  /** Default true. When false a missing key just sends no Authorization header (local servers). */
  apiKeyRequired?: boolean;
  /** Base URL of the API (…/v1), resolved from the config (region selects, user-entered URLs). */
  baseUrl: (config: Partial<Config>) => string;
  /** Extra request headers (for example OpenRouter's app attribution). */
  extraHeaders?: Record<string, string>;
  /** Whether `response_format: {type: 'json_object'}` is sent in JSON mode. Default true. */
  jsonMode?: boolean | ((model: string) => boolean);
  maxTokens?: MaxTokensSpec;
  /** Sampling temperature, or undefined to leave the provider default (reasoning models reject it). */
  temperature?: (model: string) => number | undefined;
  /**
   * Provider-specific body fields, e.g. reasoning controls. `purpose` is 'test' for the connection
   * test; `json` is true in structured-notes mode.
   */
  extraBody?: (model: string, config: Partial<Config>, purpose: 'generate' | 'test', json: boolean) => Record<string, unknown>;
  /** 'completion' (default) sends a tiny prompt; 'models' checks the model is listed by GET /models. */
  testMode?: 'completion' | 'models';
  /** Implement listModels() from GET /models. */
  listModels?: boolean;
  /** Turn a listed model's raw JSON into a name/description (OpenRouter has rich metadata). */
  describeListedModel?: (raw: Record<string, unknown>) => Partial<ListedModel>;
  /** Extra hint added to rate-limit / context errors (e.g. how to raise the limit). */
  limitHint?: string;
}

/** Normalise a base URL: trim, drop trailing slashes, require http(s). */
export function normalizeBaseUrl(raw: unknown, label: string): string {
  const url = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!url) throw new Error(`${label} server URL is required`);
  if (!/^https?:\/\/[^\s/]+/i.test(url)) {
    throw new Error(`${label} server URL must start with http:// or https:// (got "${url}")`);
  }
  return url;
}

/** Pick a base URL from a region select, falling back to the first region. */
export function regionBaseUrl(regions: Record<string, string>, configKey: string) {
  const first = Object.values(regions)[0];
  return (config: Partial<Config>) => {
    const region = String((config as Record<string, unknown>)[configKey] ?? '').trim();
    return regions[region] || first;
  };
}

/**
 * Message content: a string, or (Mistral with reasoning on) an array of chunks where only
 * `{type: 'text'}` chunks are the answer and `{type: 'thinking'}` chunks are reasoning.
 */
type Content = string | null | undefined | Array<{ type?: string; text?: string }>;

function contentText(content: Content): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('');
}

interface StreamEvent {
  error?: { message?: string; type?: string; code?: string | number; status?: number };
  choices?: Array<{
    delta?: { content?: Content };
    finish_reason?: string | null;
  }>;
}

interface CompletionResponse {
  choices?: Array<{ message?: { content?: Content }; finish_reason?: string | null }>;
}

function configValue(config: Partial<Config>, key: string | undefined): string {
  if (!key) return '';
  const v = (config as Record<string, unknown>)[key];
  return typeof v === 'string' ? v.trim() : '';
}

function createOpenAICompatibleLLM(meta: ProviderMetadata, spec: OpenAICompatSpec): LLMProvider {
  const { label } = spec;
  const keyRequired = spec.apiKeyRequired !== false;

  function apiKey(config: Partial<Config>) {
    const key = configValue(config, spec.apiKeyKey);
    if (!key && keyRequired) throw new Error(`${label} API key is required`);
    return key;
  }

  function headers(key: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...(spec.extraHeaders || {}),
    };
  }

  function friendlyError(thrown: unknown) {
    const err = thrown as HttpError;
    if (!err || typeof err !== 'object') return thrown;
    const msg = String(err.message || '');
    const hint = spec.limitHint ? ` ${spec.limitHint}` : '';
    let text: string | null = null;
    if (err.status === 401 || err.status === 403) {
      text = `${label} rejected the API key (${err.status}). Check the key in Settings. (${msg})`;
    } else if (err.status === 429) {
      text = `${label} rate-limited the request (429).${hint} Wait and retry, or configure a fallback provider. (${msg})`;
    } else if (err.status === 413 || /context[ _-]?length|maximum context|too many tokens|context window/i.test(msg)) {
      text = `${label} rejected the request: the transcript is too long for this model's context window. ` +
        `Pick a model with a larger context or configure a fallback provider. (${msg})`;
    } else if (err.status === 404 && /model/i.test(msg)) {
      text = `${label} doesn't know this model. Check the model ID in Settings. (${msg})`;
    } else if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(msg) || /fetch failed/i.test(String((err as { cause?: unknown }).cause ?? ''))) {
      text = `Couldn't reach ${label}. Check the server URL and that the server is running. (${msg})`;
    }
    if (!text) return thrown;
    const wrapped: HttpError = new Error(text);
    if (err.status) wrapped.status = err.status;
    if (err.retryAfterMs) wrapped.retryAfterMs = err.retryAfterMs;
    return wrapped;
  }

  function useJsonMode(model: string) {
    const j = spec.jsonMode ?? true;
    return typeof j === 'function' ? j(model) : j;
  }

  function buildBody(model: string, config: Partial<Config>, messages: unknown[], json: boolean | undefined, purpose: 'generate' | 'test') {
    const body: Record<string, unknown> = { model, messages };
    const temperature = spec.temperature ? spec.temperature(model) : 0.3;
    if (purpose === 'generate' && temperature !== undefined) body.temperature = temperature;
    if (purpose === 'generate' && spec.maxTokens) {
      const limit = spec.maxTokens.value(model);
      if (limit) body[spec.maxTokens.param] = limit;
    }
    if (purpose === 'test') body[spec.maxTokens?.param || 'max_tokens'] = 64;
    if (json && useJsonMode(model)) body.response_format = { type: 'json_object' };
    Object.assign(body, spec.extraBody?.(model, config, purpose, Boolean(json)) || {});
    return body;
  }

  function checkFinish(finish: string | null | undefined) {
    if (finish === 'length') {
      throw new Error(
        `${label} stopped at the model's output limit before finishing the notes. ` +
        'Try a lower reasoning setting or a model with a larger output limit, or configure a fallback provider.'
      );
    }
    if (finish === 'content_filter' || finish === 'refusal') {
      throw new Error(`${label} declined to write notes for this transcript (${finish}).`);
    }
  }

  async function streamCompletion(url: string, key: string, body: Record<string, unknown>, fetchImpl: typeof fetch, onText?: (d: string) => void) {
    const res = await fetchImpl(`${url}/chat/completions`, {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify({ ...body, stream: true }),
    });
    if (!res.ok) throw httpError(res, await res.text(), label);
    if (!res.body) throw new Error(`${label} returned an empty stream`);

    let text = '';
    let finish: string | null | undefined = null;
    const filter = createThinkFilter((d) => {
      text += d;
      onText?.(d);
    });
    for await (const event of readEvents<StreamEvent>(res.body)) {
      if (event.error) {
        const err: HttpError = new Error(`${label} error (stream): ${event.error.message || event.error.type || 'unknown'}`);
        const status = Number(event.error.status ?? event.error.code);
        if (Number.isInteger(status) && status >= 400) err.status = status;
        throw err;
      }
      const choice = event.choices?.[0];
      const delta = contentText(choice?.delta?.content);
      if (delta) filter.push(delta);
      if (choice?.finish_reason) finish = choice.finish_reason;
    }
    filter.end();
    return { text, finish };
  }

  async function plainCompletion(url: string, key: string, body: Record<string, unknown>, fetchImpl: typeof fetch) {
    const data = (await fetchJson(
      `${url}/chat/completions`,
      { method: 'POST', headers: headers(key), body: JSON.stringify(body) },
      { label, fetchImpl }
    )) as CompletionResponse | null;
    const choice = data?.choices?.[0];
    return { text: stripThink(contentText(choice?.message?.content)), finish: choice?.finish_reason };
  }

  async function generate({ systemPrompt, userPrompt, model, config, json, onText }: LLMGenerateArgs, deps: ProviderDeps = {}) {
    const key = apiKey(config);
    if (!model || !model.trim()) throw new Error(`Enter a ${label} model ID in Settings`);
    const fetchImpl = deps.fetchImpl || globalThis.fetch;
    try {
      const url = spec.baseUrl(config);
      const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];
      let body = buildBody(model, config, messages, json, 'generate');
      let result: { text: string; finish: string | null | undefined };
      try {
        result = await streamCompletion(url, key, body, fetchImpl, onText);
      } catch (thrown) {
        const err = thrown as HttpError;
        if (err.status !== 400 && err.status !== 422) throw err;
        if (body.temperature !== undefined && /temperature/i.test(err.message)) {
          // A reasoning model that only takes its default sampling; ask again without it.
          body = { ...body };
          delete body.temperature;
          result = await streamCompletion(url, key, body, fetchImpl, onText);
        } else if (json && body.response_format && /response_format|json/i.test(err.message)) {
          // The model doesn't do JSON mode; the prompt already asks for JSON, so ask again without it.
          body = { ...body };
          delete body.response_format;
          result = await streamCompletion(url, key, body, fetchImpl, onText);
        } else if (/stream/i.test(err.message)) {
          // Some models refuse to stream (often in JSON mode); ask again without streaming.
          result = await plainCompletion(url, key, body, fetchImpl);
          if (result.text) onText?.(result.text);
        } else {
          throw err;
        }
      }
      checkFinish(result.finish);
      const text = result.text.trim();
      if (!text) throw new Error(`No response from ${label}`);
      return text;
    } catch (err) {
      throw friendlyError(err);
    }
  }

  async function fetchModelList(config: Partial<Config>, fetchImpl: typeof fetch) {
    const key = apiKey(config);
    const url = spec.baseUrl(config);
    const res = (await fetchJson(`${url}/models`, { headers: headers(key) }, { label, fetchImpl })) as
      { data?: Array<Record<string, unknown>> } | null;
    return Array.isArray(res?.data) ? res.data : [];
  }

  async function test({ config, model }: ProviderTestArgs, deps: ProviderDeps = {}) {
    const fetchImpl = deps.fetchImpl || globalThis.fetch;
    if (!model || !model.trim()) throw new Error(`Enter a ${label} model ID first`);
    try {
      if (spec.testMode === 'models') {
        const list = await fetchModelList(config, fetchImpl);
        const ids = list.map((m) => String(m.id ?? '')).filter(Boolean);
        if (ids.length && !ids.includes(model)) {
          const shown = ids.slice(0, 8).join(', ');
          throw new Error(`${label} has no model "${model}". Available: ${shown}${ids.length > 8 ? ', …' : ''}`);
        }
        return;
      }
      const key = apiKey(config);
      const url = spec.baseUrl(config);
      const body = buildBody(model, config, [{ role: 'user', content: 'Reply with "OK" only.' }], false, 'test');
      await fetchJson(
        `${url}/chat/completions`,
        { method: 'POST', headers: headers(key), body: JSON.stringify(body) },
        { label, fetchImpl }
      );
    } catch (err) {
      throw friendlyError(err);
    }
  }

  async function listModels({ config }: ListModelsArgs, deps: ProviderDeps = {}): Promise<ListedModel[]> {
    try {
      const list = await fetchModelList(config, deps.fetchImpl || globalThis.fetch);
      return list
        .filter((m) => typeof m.id === 'string' && m.id)
        .map((m) => ({ id: String(m.id), ...(spec.describeListedModel?.(m) || {}) }))
        .sort((a, b) => a.id.localeCompare(b.id));
    } catch (err) {
      throw friendlyError(err);
    }
  }

  return {
    ...meta,
    ...(spec.listModels ? { canListModels: true, listModels } : {}),
    generate,
    test,
  };
}

export { createOpenAICompatibleLLM };

/** A select option's saved value when it is one of `allowed` (so 'auto' or junk sends nothing). */
export function selectedValue(config: Partial<Config>, key: string, allowed: readonly string[]): string | undefined {
  const raw = (config as Record<string, unknown>)[key];
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return allowed.includes(v) ? v : undefined;
}

/** A reasoning-effort select field with an "Auto" default and the given levels. */
export function effortOption(configKey: string, levels: Array<[value: string, label: string]>, hint: string) {
  return {
    configKey,
    label: 'Reasoning effort',
    type: 'select' as const,
    defaultValue: 'auto',
    hint,
    choices: [{ value: 'auto', label: 'Auto (model default)' }, ...levels.map(([value, label]) => ({ value, label }))],
  };
}

/** A region select field. */
export function regionOption(configKey: string, regions: Array<[value: string, label: string]>, hint: string) {
  return {
    configKey,
    label: 'Region',
    type: 'select' as const,
    defaultValue: regions[0][0],
    hint,
    choices: regions.map(([value, label]) => ({ value, label })),
  };
}
