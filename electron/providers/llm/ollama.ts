import type { Config, LLMGenerateArgs, LLMProvider, ListModelsArgs, ListedModel, ProviderDeps, ProviderTestArgs } from '../../shared';
import { fetchJson, httpError, type HttpError } from '../shared/http';
import { normalizeBaseUrl } from '../shared/openai-compat-llm';
import { createThinkFilter } from '../shared/think';

// Ollama runs models on the user's own machine. Its native /api/chat is used rather than the
// OpenAI-compatible /v1 endpoint because only the native API takes `options.num_ctx`: Ollama's
// default context (a few thousand tokens) would silently cut a meeting transcript short.

const DEFAULT_BASE = 'http://localhost:11434';
const DEFAULT_CONTEXT = '32768';

function baseUrl(config: Partial<Config>) {
  // Accept the OpenAI-style URL too (…:11434/v1), which people often copy from other apps.
  return normalizeBaseUrl(config.ollamaBaseUrl || DEFAULT_BASE, 'Ollama').replace(/\/v1$/, '');
}

function contextSize(config: Partial<Config>) {
  const n = parseInt(String(config.ollamaContextSize || DEFAULT_CONTEXT), 10);
  return Number.isFinite(n) && n >= 2048 ? n : parseInt(DEFAULT_CONTEXT, 10);
}

function friendlyError(thrown: unknown, config: Partial<Config>) {
  const err = thrown as HttpError & { cause?: unknown };
  const msg = String(err?.message || '');
  if (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(msg) || /ECONNREFUSED/.test(String(err?.cause ?? ''))) {
    let where = DEFAULT_BASE;
    try { where = baseUrl(config); } catch { /* keep the default */ }
    return new Error(`Couldn't reach Ollama at ${where}. Start Ollama (or check the server URL) and try again.`);
  }
  if (err?.status === 404 && /model/i.test(msg)) {
    return new Error(`${msg}. Pull it first with \`ollama pull <model>\`, or pick an installed model.`);
  }
  return thrown;
}

/** One line of Ollama's NDJSON chat stream. */
interface ChatChunk {
  message?: { content?: string };
  done?: boolean;
  done_reason?: string;
  error?: string;
}

/** Yield each JSON object of a newline-delimited JSON body. */
async function* readNdjson<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop()!;
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line) as T;
    }
    if (done) return;
  }
}

async function generate({ systemPrompt, userPrompt, model, config, json, onText }: LLMGenerateArgs, deps: ProviderDeps = {}) {
  if (!model || !model.trim()) throw new Error('Enter an Ollama model ID in Settings');
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  try {
    const res = await fetchImpl(`${baseUrl(config)}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        stream: true,
        ...(json ? { format: 'json' } : {}),
        options: { num_ctx: contextSize(config), temperature: 0.3 },
      }),
    });
    if (!res.ok) throw httpError(res, await res.text(), 'Ollama');
    if (!res.body) throw new Error('Ollama returned an empty stream');

    let text = '';
    let doneReason: string | undefined;
    const filter = createThinkFilter((d) => {
      text += d;
      onText?.(d);
    });
    for await (const chunk of readNdjson<ChatChunk>(res.body)) {
      if (chunk.error) throw new Error(`Ollama error: ${chunk.error}`);
      const delta = chunk.message?.content || '';
      if (delta) filter.push(delta);
      if (chunk.done) doneReason = chunk.done_reason;
    }
    filter.end();
    if (doneReason === 'length') {
      throw new Error('Ollama stopped at the output limit before finishing the notes. Raise the context size or pick a larger model.');
    }
    if (!text.trim()) throw new Error('No response from Ollama');
    return text.trim();
  } catch (err) {
    throw friendlyError(err, config);
  }
}

interface TagsResponse {
  models?: Array<{ name?: string; model?: string; details?: { parameter_size?: string; quantization_level?: string } }>;
}

async function installedModels(config: Partial<Config>, fetchImpl: typeof fetch) {
  const data = (await fetchJson(`${baseUrl(config)}/api/tags`, {}, { label: 'Ollama', fetchImpl })) as TagsResponse | null;
  return Array.isArray(data?.models) ? data.models : [];
}

/** True when `wanted` names an installed model (`llama3.2` matches `llama3.2:latest`). */
function isInstalled(names: string[], wanted: string) {
  return names.includes(wanted) || (!wanted.includes(':') && names.includes(`${wanted}:latest`));
}

async function test({ config, model }: ProviderTestArgs, deps: ProviderDeps = {}) {
  if (!model || !model.trim()) throw new Error('Enter an Ollama model ID first');
  try {
    const names = (await installedModels(config, deps.fetchImpl || globalThis.fetch))
      .map((m) => String(m.name || m.model || ''))
      .filter(Boolean);
    if (!isInstalled(names, model)) {
      throw new Error(
        `Ollama has no model "${model}". Run \`ollama pull ${model}\`` +
        (names.length ? `, or pick an installed one: ${names.slice(0, 8).join(', ')}` : '') + '.'
      );
    }
  } catch (err) {
    throw friendlyError(err, config);
  }
}

async function listModels({ config }: ListModelsArgs, deps: ProviderDeps = {}): Promise<ListedModel[]> {
  try {
    return (await installedModels(config, deps.fetchImpl || globalThis.fetch))
      .map((m) => {
        const id = String(m.name || m.model || '');
        const size = [m.details?.parameter_size, m.details?.quantization_level].filter(Boolean).join(', ');
        return { id, ...(size ? { name: `${id} (${size})` } : {}) };
      })
      .filter((m) => m.id)
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (err) {
    throw friendlyError(err, config);
  }
}

const provider: LLMProvider = {
  id: 'ollama',
  name: 'Ollama',
  badge: 'Local',
  icon: 'ollama',
  group: 'local',
  pricing: 'Free; runs on your computer',
  description:
    'Runs open models on your own machine, so transcripts never leave it. Needs a capable GPU or Apple Silicon for long meetings.',
  credentials: [
    {
      configKey: 'ollamaBaseUrl',
      label: 'Ollama server URL',
      type: 'text',
      placeholder: DEFAULT_BASE,
      defaultValue: DEFAULT_BASE,
      hint: 'Where Ollama is listening. The default works when Ollama runs on this computer.',
      link: { href: 'https://ollama.com/download', label: 'Download Ollama' },
      required: true,
    },
  ],
  options: [
    {
      configKey: 'ollamaContextSize',
      label: 'Context size',
      type: 'select',
      defaultValue: DEFAULT_CONTEXT,
      hint: 'How much of the transcript the model can read at once. About 10K tokens per hour of talk; larger sizes need more memory.',
      choices: [
        { value: '8192', label: '8K tokens (short meetings, low memory)' },
        { value: '16384', label: '16K tokens' },
        { value: '32768', label: '32K tokens (about 2–3 hours; default)' },
        { value: '65536', label: '64K tokens' },
        { value: '131072', label: '128K tokens (needs a lot of memory)' },
      ],
    },
  ],
  guide: [
    { text: 'Install Ollama', url: 'https://ollama.com/download' },
    { text: 'Pull a model, e.g. run `ollama pull gpt-oss:20b` in a terminal' },
    { text: 'Leave the server URL as is, then pick the model (or load the installed ones under Custom)' },
  ],
  // Tags from the Ollama library; the model must be pulled first. Any installed model works under Custom.
  models: [
    { id: 'gpt-oss:20b', name: 'GPT-OSS 20B', badge: 'Default', description: "OpenAI's open-weight reasoning model; needs about 16 GB of memory." },
    { id: 'gemma4:12b', name: 'Gemma 4 12B', badge: 'Balanced', description: "Google's open model with a long context; runs on most 16 GB machines." },
    { id: 'qwen3.6:27b', name: 'Qwen 3.6 27B', badge: 'Multilingual', description: 'Strong multilingual reasoning model; needs about 24 GB of memory.' },
    { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', badge: 'Light', description: 'Small multilingual model for laptops with 8–16 GB of memory.' },
  ],
  olderModels: [
    { id: 'llama3.1:8b', name: 'Llama 3.1 8B', badge: 'Older', description: "Meta's small Llama model (128K context)." },
    { id: 'gemma3:12b', name: 'Gemma 3 12B', badge: 'Older', description: "Google's previous Gemma model." },
  ],
  defaultModel: 'gpt-oss:20b',
  allowCustomModel: true,
  canListModels: true,
  generate,
  test,
  listModels,
  _internals: { readNdjson, isInstalled, baseUrl },
};

export default provider;
