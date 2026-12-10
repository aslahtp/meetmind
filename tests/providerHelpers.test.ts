import { describe, it, expect, vi, type Mock } from 'vitest';
import { stripThink, createThinkFilter } from '../electron/providers/shared/think';
import { pollUntil } from '../electron/providers/shared/poll';
import { wordsToSegments } from '../electron/providers/shared/words-to-segments';
import { createOpenAICompatibleLLM, normalizeBaseUrl, regionBaseUrl } from '../electron/providers/shared/openai-compat-llm';
import { transcribeInChunks } from '../electron/providers/shared/chunked-stt';
import type { Config } from '../electron/shared';

type FetchMock = Mock<typeof fetch>;

function fakeResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'x',
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

/** A 200 SSE response of OpenAI-style chunks, split mid-way to exercise buffering. */
function sseResponse(chunks: Array<Record<string, unknown>>): Response {
  const sse = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  const bytes = new TextEncoder().encode(sse);
  const mid = Math.floor(bytes.length / 2);
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: new ReadableStream({
      start(c) { c.enqueue(bytes.slice(0, mid)); c.enqueue(bytes.slice(mid)); c.close(); },
    }),
  } as unknown as Response;
}

const deltas = (parts: string[], finish = 'stop') => [
  ...parts.map((content) => ({ choices: [{ delta: { content } }] })),
  { choices: [{ delta: {}, finish_reason: finish }] },
];

const bodyOf = (fetchImpl: FetchMock, n = 0) => JSON.parse(String(fetchImpl.mock.calls[n]?.[1]?.body));

describe('think stripping', () => {
  it('strips a leading reasoning block from a full answer', () => {
    expect(stripThink('<think>plan</think>\n\n# Notes')).toBe('# Notes');
    expect(stripThink('  <think>unfinished')).toBe('');
    expect(stripThink('# Notes <think>kept</think>')).toBe('# Notes <think>kept</think>');
  });

  it('filters a streamed block split across deltas', () => {
    const out: string[] = [];
    const f = createThinkFilter((d) => out.push(d));
    for (const d of ['\n<th', 'ink>a lot of ', 'reasoning</thi', 'nk>', '\n\n', '# No', 'tes']) f.push(d);
    f.end();
    expect(out.join('')).toBe('# Notes');
  });

  it('passes text through untouched when there is no block', () => {
    const out: string[] = [];
    const f = createThinkFilter((d) => out.push(d));
    for (const d of ['<', 'p>hi', '</p>']) f.push(d);
    f.end();
    expect(out.join('')).toBe('<p>hi</p>');
  });

  it('flushes a short answer that looked like an opening tag', () => {
    const out: string[] = [];
    const f = createThinkFilter((d) => out.push(d));
    f.push('<th');
    f.end();
    expect(out.join('')).toBe('<th');
  });
});

describe('pollUntil', () => {
  it('returns the first defined result and reports progress', async () => {
    const results = [undefined, undefined, 'done'];
    const ticks: number[] = [];
    const sleepImpl = vi.fn(async () => {});
    const out = await pollUntil(async () => results.shift(), { sleepImpl, intervalMs: 10, timeoutMs: 100, onTick: (f) => ticks.push(f) });
    expect(out).toBe('done');
    expect(sleepImpl).toHaveBeenCalledTimes(2);
    expect(ticks).toEqual([0, 0.1]);
  });

  it('times out', async () => {
    await expect(pollUntil(async () => undefined, { sleepImpl: async () => {}, intervalMs: 10, timeoutMs: 20, label: 'X' }))
      .rejects.toThrow(/X job did not finish/);
  });
});

describe('wordsToSegments', () => {
  it('groups by speaker, attaches punctuation and names speakers in order of appearance', () => {
    const segs = wordsToSegments([
      { text: 'Hello', start: 0, end: 0.4, speaker: 'speaker_3' },
      { text: 'there', start: 0.5, end: 0.8, speaker: 'speaker_3' },
      { text: '.', start: 0.8, end: 0.8, speaker: 'speaker_3', punctuation: true },
      { text: 'Hi', start: 1, end: 1.2, speaker: 'speaker_0' },
      { text: 'again', start: 5, end: 5.4, speaker: 'speaker_0' },
    ]);
    expect(segs).toEqual([
      { speaker: 'Speaker 1', text: 'Hello there.', startTime: 0, endTime: 0.8 },
      { speaker: 'Speaker 2', text: 'Hi', startTime: 1, endTime: 1.2 },
      { speaker: 'Speaker 2', text: 'again', startTime: 5, endTime: 5.4 },
    ]);
  });
});

describe('OpenAI-compatible LLM factory', () => {
  const meta = {
    id: 'acme',
    name: 'Acme',
    credentials: [{ configKey: 'acmeApiKey', label: 'Acme API key', type: 'password' as const, required: true }],
    models: [{ id: 'acme-1', name: 'Acme 1' }],
    defaultModel: 'acme-1',
  };
  const make = (spec: Partial<Parameters<typeof createOpenAICompatibleLLM>[1]> = {}) =>
    createOpenAICompatibleLLM(meta, { label: 'Acme', apiKeyKey: 'acmeApiKey', baseUrl: () => 'https://api.acme.test/v1', ...spec });
  const config = { acmeApiKey: ' key ' } as unknown as Partial<Config>;
  const args = { systemPrompt: 's', userPrompt: 'u', model: 'acme-1', config };

  it('streams a completion, sends auth, JSON mode and provider extras', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse(deltas(['{"a"', ':1}'])));
    const seen: string[] = [];
    const llm = make({
      extraHeaders: { 'X-Title': 'MeetMind' },
      maxTokens: { param: 'max_completion_tokens', value: () => 1000 },
      extraBody: () => ({ reasoning_effort: 'low' }),
    });
    const text = await llm.generate({ ...args, json: true, onText: (d) => seen.push(d) }, { fetchImpl });
    expect(text).toBe('{"a":1}');
    expect(seen.join('')).toBe('{"a":1}');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.acme.test/v1/chat/completions');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer key');
    expect((init?.headers as Record<string, string>)['X-Title']).toBe('MeetMind');
    const body = bodyOf(fetchImpl);
    expect(body).toMatchObject({
      model: 'acme-1', stream: true, temperature: 0.3, max_completion_tokens: 1000,
      response_format: { type: 'json_object' }, reasoning_effort: 'low',
    });
    expect(body.messages).toEqual([{ role: 'system', content: 's' }, { role: 'user', content: 'u' }]);
  });

  it('omits temperature when the provider says so and JSON mode when unsupported', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse(deltas(['ok'])));
    await make({ temperature: () => undefined, jsonMode: false }).generate({ ...args, json: true }, { fetchImpl });
    const body = bodyOf(fetchImpl);
    expect(body.temperature).toBeUndefined();
    expect(body.response_format).toBeUndefined();
  });

  it('strips inline reasoning and ignores reasoning_content deltas', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse([
      { choices: [{ delta: { reasoning_content: 'hidden' } }] },
      ...deltas(['<think>hmm', '</think>\n', '# Notes']),
    ]));
    const seen: string[] = [];
    const text = await make().generate({ ...args, onText: (d) => seen.push(d) }, { fetchImpl });
    expect(text).toBe('# Notes');
    expect(seen.join('')).toBe('# Notes');
  });

  it('throws on a truncated answer so the fallback runs', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse(deltas(['# No'], 'length')));
    await expect(make().generate(args, { fetchImpl })).rejects.toThrow(/output limit/);
  });

  it('retries without response_format when the model rejects JSON mode', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(400, { error: { message: 'response_format json_object is not supported by this model' } }))
      .mockResolvedValueOnce(sseResponse(deltas(['{}'])));
    expect(await make().generate({ ...args, json: true }, { fetchImpl })).toBe('{}');
    expect(bodyOf(fetchImpl, 1).response_format).toBeUndefined();
  });

  it('falls back to a non-streamed request when streaming is refused', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(400, { error: { message: 'stream is not supported' } }))
      .mockResolvedValueOnce(fakeResponse(200, { choices: [{ message: { content: '<think>x</think>Done' }, finish_reason: 'stop' }] }));
    expect(await make().generate(args, { fetchImpl })).toBe('Done');
    expect(bodyOf(fetchImpl, 1).stream).toBeUndefined();
  });

  it('maps rate limits, bad keys and stream errors to clear messages', async () => {
    const limited = vi.fn<typeof fetch>(async () => fakeResponse(429, { error: { message: 'slow down' } }, { 'retry-after': '3' }));
    await expect(make().generate(args, { fetchImpl: limited })).rejects.toMatchObject({ status: 429, retryAfterMs: 3000, message: expect.stringMatching(/rate-limited/) });
    const bad = vi.fn<typeof fetch>(async () => fakeResponse(401, { error: { message: 'invalid key' } }));
    await expect(make().generate(args, { fetchImpl: bad })).rejects.toThrow(/rejected the API key/);
    const streamErr = vi.fn<typeof fetch>(async () => sseResponse([{ error: { message: 'boom', code: 502 } }]));
    await expect(make().generate(args, { fetchImpl: streamErr })).rejects.toMatchObject({ status: 502 });
  });

  it('requires a key unless the provider is keyless, and a model', async () => {
    await expect(make().generate({ ...args, config: {} }, {})).rejects.toThrow(/Acme API key is required/);
    await expect(make().generate({ ...args, model: ' ' }, {})).rejects.toThrow(/model ID/);
    const fetchImpl = vi.fn<typeof fetch>(async () => sseResponse(deltas(['ok'])));
    await make({ apiKeyRequired: false }).generate({ ...args, config: {} }, { fetchImpl });
    expect((fetchImpl.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('tests with a tiny completion, or against the model list', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { choices: [] }));
    await make({ maxTokens: { param: 'max_completion_tokens', value: () => 1 } }).test({ config, model: 'acme-1' }, { fetchImpl });
    expect(bodyOf(fetchImpl)).toMatchObject({ model: 'acme-1', max_completion_tokens: 64 });

    const list = vi.fn<typeof fetch>(async () => fakeResponse(200, { data: [{ id: 'a' }, { id: 'b' }] }));
    const local = make({ testMode: 'models', apiKeyRequired: false, listModels: true });
    await local.test({ config: {}, model: 'a' }, { fetchImpl: list });
    await expect(local.test({ config: {}, model: 'zzz' }, { fetchImpl: list })).rejects.toThrow(/no model "zzz".*a, b/);
    expect(list.mock.calls[0][0]).toBe('https://api.acme.test/v1/models');
  });

  it('lists models sorted, with provider-specific names', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { data: [{ id: 'z', name: 'Zed' }, { id: 'a' }, { name: 'no id' }] }));
    const llm = make({ listModels: true, describeListedModel: (m) => (m.name ? { name: String(m.name) } : {}) });
    expect(llm.canListModels).toBe(true);
    expect(await llm.listModels!({ config }, { fetchImpl })).toEqual([{ id: 'a' }, { id: 'z', name: 'Zed' }]);
    expect(make().listModels).toBeUndefined();
  });

  it('normalises user-entered base URLs and picks region URLs', () => {
    expect(normalizeBaseUrl(' http://localhost:1234/v1/ ', 'X')).toBe('http://localhost:1234/v1');
    expect(() => normalizeBaseUrl('localhost:1234', 'X')).toThrow(/http/);
    expect(() => normalizeBaseUrl('', 'X')).toThrow(/required/);
    const pick = regionBaseUrl({ intl: 'https://a', cn: 'https://b' }, 'acmeRegion');
    expect(pick({ acmeRegion: 'cn' } as unknown as Partial<Config>)).toBe('https://b');
    expect(pick({} as Partial<Config>)).toBe('https://a');
  });
});

describe('transcribeInChunks', () => {
  it('sends each window, retries 429s, offsets and merges segments', async () => {
    let calls = 0;
    const request = vi.fn(async (_audio: Uint8Array, { index }: { index: number }) => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('limited'), { status: 429, retryAfterMs: 5 });
      return { index };
    });
    const sleepImpl = vi.fn(async () => {});
    const progress: number[] = [];
    const segs = await transcribeInChunks({
      wavPath: '/x.wav',
      label: 'T',
      chunkSeconds: 600,
      overlapSeconds: 2,
      request,
      parse: (r, { start }) => [{ speaker: 'Speaker 1', text: `c${(r as { index: number }).index}`, startTime: start, endTime: start + 1 }],
      onProgress: (f) => progress.push(f),
      deps: { durationSeconds: 900, sleepImpl, extractChunk: () => new Uint8Array(4) },
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(sleepImpl).toHaveBeenCalledWith(5);
    expect(segs.map((s) => [s.text, s.startTime])).toEqual([['c0', 0], ['c1', 598]]);
    expect(progress).toEqual([0, 0.5, 1]);
  });
});
