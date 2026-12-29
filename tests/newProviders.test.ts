import { describe, it, expect, vi, beforeAll, afterAll, type Mock } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { llmRegistry, sttRegistry } from '../electron/providers/index';
import type { Config, LLMProvider } from '../electron/shared';
import ollama from '../electron/providers/llm/ollama';
import deepgram from '../electron/providers/stt/deepgram';
import openaiStt from '../electron/providers/stt/openai';
import elevenlabs from '../electron/providers/stt/elevenlabs';
import speechmatics from '../electron/providers/stt/speechmatics';
import gladia from '../electron/providers/stt/gladia';
import revai from '../electron/providers/stt/revai';
import voxtral from '../electron/providers/stt/voxtral';
import azure from '../electron/providers/stt/azure';

type FetchMock = Mock<typeof fetch>;

function fakeResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'x',
    headers: { get: () => null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

function streamResponse(text: string): Response {
  const bytes = new TextEncoder().encode(text);
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }),
  } as unknown as Response;
}

const sse = (...contents: string[]) => streamResponse(
  contents.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('')
  + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
);

const urlOf = (f: FetchMock, n = 0) => String(f.mock.calls[n]?.[0]);
const initOf = (f: FetchMock, n = 0): RequestInit => f.mock.calls[n]?.[1] ?? {};
const headersOf = (f: FetchMock, n = 0) => (initOf(f, n).headers || {}) as Record<string, string>;
const bodyOf = (f: FetchMock, n = 0) => JSON.parse(String(initOf(f, n).body));
const formOf = (f: FetchMock, n = 0) => initOf(f, n).body as FormData;
const cfg = (values: Record<string, string>) => values as unknown as Partial<Config>;

// ── Note-generation providers built on the OpenAI-compatible factory ────────────────────

const FACTORY_LLMS: Array<{ id: string; key: string; url: string; config?: Record<string, string> }> = [
  { id: 'openai', key: 'openaiApiKey', url: 'https://api.openai.com/v1/chat/completions' },
  { id: 'xai', key: 'xaiApiKey', url: 'https://api.x.ai/v1/chat/completions' },
  { id: 'mistral', key: 'mistralApiKey', url: 'https://api.mistral.ai/v1/chat/completions' },
  { id: 'deepseek', key: 'deepseekApiKey', url: 'https://api.deepseek.com/chat/completions' },
  { id: 'qwen', key: 'qwenApiKey', url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions' },
  { id: 'qwen', key: 'qwenApiKey', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', config: { qwenRegion: 'cn' } },
  { id: 'kimi', key: 'moonshotApiKey', url: 'https://api.moonshot.ai/v1/chat/completions' },
  { id: 'kimi', key: 'moonshotApiKey', url: 'https://api.moonshot.cn/v1/chat/completions', config: { moonshotRegion: 'cn' } },
  { id: 'glm', key: 'zaiApiKey', url: 'https://api.z.ai/api/paas/v4/chat/completions' },
  { id: 'glm', key: 'zaiApiKey', url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', config: { zaiRegion: 'cn' } },
  { id: 'minimax', key: 'minimaxApiKey', url: 'https://api.minimax.io/v1/chat/completions' },
  { id: 'openrouter', key: 'openrouterApiKey', url: 'https://openrouter.ai/api/v1/chat/completions' },
  { id: 'together', key: 'togetherApiKey', url: 'https://api.together.ai/v1/chat/completions' },
  { id: 'fireworks', key: 'fireworksApiKey', url: 'https://api.fireworks.ai/inference/v1/chat/completions' },
  { id: 'lmstudio', key: 'lmstudioBaseUrl', url: 'http://localhost:1234/v1/chat/completions' },
  { id: 'custom', key: 'customLlmApiKey', url: 'http://gpu-box:8000/v1/chat/completions', config: { customLlmBaseUrl: 'http://gpu-box:8000/v1/' } },
];

describe('OpenAI-compatible note providers', () => {
  for (const t of FACTORY_LLMS) {
    it(`${t.id} streams from ${new URL(t.url).host}`, async () => {
      const llm = llmRegistry.get(t.id);
      const model = llm.defaultModel || 'my-model';
      const fetchImpl = vi.fn<typeof fetch>(async () => sse('# Notes'));
      const config = cfg({ [t.key]: t.key.endsWith('Url') ? 'http://localhost:1234/v1' : 'secret', ...(t.config || {}) });
      const text = await llm.generate({ systemPrompt: 's', userPrompt: 'u', model, config }, { fetchImpl });
      expect(text).toBe('# Notes');
      expect(urlOf(fetchImpl)).toBe(t.url);
      expect(bodyOf(fetchImpl)).toMatchObject({ model, stream: true });
      if (t.key.endsWith('ApiKey')) expect(headersOf(fetchImpl).Authorization).toBe('Bearer secret');
      else expect(headersOf(fetchImpl).Authorization).toBeUndefined();
    });
  }

  const run = async (id: string, model: string, values: Record<string, string>, json = false) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sse('{}'));
    await llmRegistry.get(id).generate({ systemPrompt: 's', userPrompt: 'u', model, config: cfg(values), json }, { fetchImpl });
    return { body: bodyOf(fetchImpl), headers: headersOf(fetchImpl) };
  };

  it('OpenAI omits temperature on reasoning models and sends the chosen effort', async () => {
    const { body } = await run('openai', 'gpt-6.2-sol', { openaiApiKey: 'k', openaiReasoningEffort: 'high' });
    expect(body.temperature).toBeUndefined();
    expect(body.reasoning_effort).toBe('high');
    const auto = await run('openai', 'gpt-6.2-sol', { openaiApiKey: 'k', openaiReasoningEffort: 'auto' });
    expect(auto.body.reasoning_effort).toBeUndefined();
  });

  it('Kimi K3 leaves temperature to the model', async () => {
    const { body } = await run('kimi', 'kimi-k3.1-pro', { moonshotApiKey: 'k', moonshotReasoningEffort: 'low' });
    expect(body.temperature).toBeUndefined();
    expect(body.reasoning_effort).toBe('low');
    expect((await run('kimi', 'kimi-k3.1-pro', { moonshotApiKey: 'k', moonshotReasoningEffort: 'auto' })).body.reasoning_effort).toBeUndefined();
  });

  it('Kimi K3.2 Flash thinks at High unless told otherwise', async () => {
    const effort = async (values: Record<string, string>) => (await run('kimi', 'kimi-k3.2-flash', { moonshotApiKey: 'k', ...values })).body;
    expect((await effort({})).reasoning_effort).toBe('high');
    expect((await effort({ moonshotReasoningEffort: 'auto' })).reasoning_effort).toBe('high');
    expect((await effort({ moonshotReasoningEffort: 'low' })).reasoning_effort).toBe('low');
    expect((await effort({ moonshotReasoningEffort: 'max' })).reasoning_effort).toBe('max');
    expect((await effort({})).temperature).toBeUndefined();
  });

  it('Qwen turns thinking off in JSON mode and honours the setting otherwise', async () => {
    expect((await run('qwen', 'qwen3.7-plus', { qwenApiKey: 'k', qwenThinking: 'on' }, true)).body.enable_thinking).toBe(false);
    expect((await run('qwen', 'qwen3.7-plus', { qwenApiKey: 'k', qwenThinking: 'on' })).body.enable_thinking).toBe(true);
    expect((await run('qwen', 'qwen3.7-plus', { qwenApiKey: 'k' })).body.enable_thinking).toBeUndefined();
  });

  it('GLM sends the thinking switch', async () => {
    expect((await run('glm', 'glm-5.4', { zaiApiKey: 'k', zaiThinking: 'disabled' })).body.thinking).toEqual({ type: 'disabled' });
  });

  it('MiniMax asks for reasoning separately and skips JSON mode', async () => {
    const { body } = await run('minimax', 'MiniMax-M4', { minimaxApiKey: 'k' }, true);
    expect(body.reasoning_split).toBe(true);
    expect(body.response_format).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });

  it('OpenRouter sends app attribution headers', async () => {
    const { headers } = await run('openrouter', 'deepseek/deepseek-v4.1-flash', { openrouterApiKey: 'k' });
    expect(headers['X-OpenRouter-Title']).toBe('MeetMind');
    expect(headers['HTTP-Referer']).toMatch(/^https:\/\//);
  });

  it('OpenRouter lists models with their prices', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, {
      data: [{ id: 'x/y', name: 'X: Y', pricing: { prompt: '0.0000003', completion: '0.0000012' } }],
    }));
    const models = await llmRegistry.get('openrouter').listModels!({ config: cfg({ openrouterApiKey: 'k' }) }, { fetchImpl });
    expect(models).toEqual([{ id: 'x/y', name: 'X: Y ($0.3 / $1.2 per 1M)' }]);
  });

  it('Custom and LM Studio need a model ID and a valid server URL', async () => {
    const custom = llmRegistry.get('custom');
    await expect(custom.generate({ systemPrompt: 's', userPrompt: 'u', model: '', config: cfg({ customLlmBaseUrl: 'http://x/v1' }) }))
      .rejects.toThrow(/model ID/);
    await expect(custom.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: cfg({ customLlmBaseUrl: 'x/v1' }) }))
      .rejects.toThrow(/http/);
    const list = vi.fn<typeof fetch>(async () => fakeResponse(200, { data: [{ id: 'qwen3-8b' }] }));
    await llmRegistry.get('lmstudio').test({ config: cfg({}), model: 'qwen3-8b' }, { fetchImpl: list });
    expect(urlOf(list)).toBe('http://localhost:1234/v1/models');
  });

  it('maps retired model IDs to current ones', () => {
    const map = (p: LLMProvider) => p._deprecatedModels || {};
    expect(map(llmRegistry.get('openai')).o3).toBe('gpt-6.2-sol');
    expect(map(llmRegistry.get('deepseek'))['deepseek-chat']).toBe('deepseek-flash');
  });
});

describe('Ollama', () => {
  const ndjson = (...lines: object[]) => streamResponse(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');

  it('streams from the native chat API with the chosen context size', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ndjson(
      { message: { content: '<think>x</think>' }, done: false },
      { message: { content: '{"a":' }, done: false },
      { message: { content: '1}' }, done: true, done_reason: 'stop' },
    ));
    const seen: string[] = [];
    const text = await ollama.generate({
      systemPrompt: 's', userPrompt: 'u', model: 'gpt-oss:20b', json: true,
      config: cfg({ ollamaBaseUrl: 'http://localhost:11434/v1/', ollamaContextSize: '65536' }),
      onText: (d) => seen.push(d),
    }, { fetchImpl });
    expect(text).toBe('{"a":1}');
    expect(seen.join('')).toBe('{"a":1}');
    expect(urlOf(fetchImpl)).toBe('http://localhost:11434/api/chat');
    expect(bodyOf(fetchImpl)).toMatchObject({ model: 'gpt-oss:20b', stream: true, format: 'json', options: { num_ctx: 65536 } });
  });

  it('throws when the answer was cut off', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ndjson({ message: { content: 'partial' }, done: true, done_reason: 'length' }));
    await expect(ollama.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: cfg({}) }, { fetchImpl }))
      .rejects.toThrow(/output limit/);
  });

  it('explains when Ollama is not running', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw new TypeError('fetch failed'); });
    await expect(ollama.test({ config: cfg({}), model: 'm' }, { fetchImpl })).rejects.toThrow(/Couldn't reach Ollama at http:\/\/localhost:11434/);
  });

  it('checks the model is pulled and lists installed models', async () => {
    const tags = { models: [{ name: 'llama3.2:latest', details: { parameter_size: '3B', quantization_level: 'Q4_K_M' } }] };
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, tags));
    await ollama.test({ config: cfg({}), model: 'llama3.2' }, { fetchImpl });
    await expect(ollama.test({ config: cfg({}), model: 'gpt-oss:20b' }, { fetchImpl })).rejects.toThrow(/ollama pull gpt-oss:20b/);
    expect(await ollama.listModels!({ config: cfg({}) }, { fetchImpl })).toEqual([{ id: 'llama3.2:latest', name: 'llama3.2:latest (3B, Q4_K_M)' }]);
  });
});

// ── Speech-to-text providers ─────────────────────────────────────────────────────────────

let wavPath = '';
beforeAll(() => {
  wavPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'meetmind-stt-')), 'a.wav');
  fs.writeFileSync(wavPath, Buffer.from('RIFF....WAVEfake'));
});
afterAll(() => fs.rmSync(path.dirname(wavPath), { recursive: true, force: true }));

const noSleep = { sleepImpl: async () => {} };
const chunked = { durationSeconds: 60, extractChunk: () => new Uint8Array(8), ...noSleep };

describe('Deepgram STT', () => {
  it('posts the WAV with diarization and multilingual settings and reads utterances', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, {
      results: { utterances: [
        { start: 0, end: 1.5, transcript: 'Namaste everyone.', speaker: 1 },
        { start: 1.6, end: 3, transcript: 'Let us start.', speaker: 0 },
      ] },
    }));
    const segs = await deepgram.transcribe({
      wavPath, model: 'nova-3', config: cfg({ deepgramApiKey: 'k', deepgramKeyterms: 'MeetMind, Kubernetes' }),
    }, { fetchImpl });
    expect(segs).toEqual([
      { speaker: 'Speaker 1', text: 'Namaste everyone.', startTime: 0, endTime: 1.5 },
      { speaker: 'Speaker 2', text: 'Let us start.', startTime: 1.6, endTime: 3 },
    ]);
    const url = new URL(urlOf(fetchImpl));
    expect(url.origin + url.pathname).toBe('https://api.deepgram.com/v1/listen');
    expect(url.searchParams.get('language')).toBe('multi');
    expect(url.searchParams.get('diarize_model')).toBe('latest');
    expect(url.searchParams.getAll('keyterm')).toEqual(['MeetMind', 'Kubernetes']);
    expect(headersOf(fetchImpl)).toMatchObject({ Authorization: 'Token k', 'Content-Type': 'audio/wav' });
  });

  it('falls back to words grouped by speaker, and uses the EU host', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, {
      results: { channels: [{ alternatives: [{ words: [
        { punctuated_word: 'Hi.', start: 0, end: 0.3, speaker: 0 },
        { punctuated_word: 'Hello.', start: 0.5, end: 0.9, speaker: 1 },
      ] }] }] },
    }));
    const segs = await deepgram.transcribe({ wavPath, model: 'nova-2', config: cfg({ deepgramApiKey: 'k', deepgramRegion: 'eu', deepgramLanguage: 'detect' }) }, { fetchImpl });
    expect(segs.map((s) => [s.speaker, s.text])).toEqual([['Speaker 1', 'Hi.'], ['Speaker 2', 'Hello.']]);
    const url = new URL(urlOf(fetchImpl));
    expect(url.host).toBe('api.eu.deepgram.com');
    expect(url.searchParams.get('detect_language')).toBe('true');
    expect(url.searchParams.getAll('keyterm')).toEqual([]);
  });

  it('rejects an empty transcript and tests the key', async () => {
    const empty = vi.fn<typeof fetch>(async () => fakeResponse(200, { results: {} }));
    await expect(deepgram.transcribe({ wavPath, model: 'nova-3', config: cfg({ deepgramApiKey: 'k' }) }, { fetchImpl: empty })).rejects.toThrow(/No speech/);
    const bad = vi.fn<typeof fetch>(async () => fakeResponse(401, { err_msg: 'Invalid credentials' }));
    await expect(deepgram.test({ config: cfg({ deepgramApiKey: 'k' }), model: 'nova-3' }, { fetchImpl: bad })).rejects.toMatchObject({ status: 401 });
    expect(urlOf(bad)).toBe('https://api.deepgram.com/v1/projects');
  });
});

describe('OpenAI STT', () => {
  it('uses diarized_json for the diarize model and marks speakers per window', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { segments: [{ start: 1, end: 2, text: 'Hi', speaker: 'A' }] }));
    const segs = await openaiStt.transcribe({
      wavPath, model: 'gpt-4o-transcribe-diarize', config: cfg({ openaiApiKey: 'k', openaiSttLanguage: 'en' }),
    }, { fetchImpl, ...chunked, durationSeconds: 900 });
    expect(urlOf(fetchImpl)).toBe('https://api.openai.com/v1/audio/transcriptions');
    const form = formOf(fetchImpl);
    expect(form.get('response_format')).toBe('diarized_json');
    expect(form.get('chunking_strategy')).toBe('auto');
    expect(form.get('prompt')).toBeNull();
    expect(segs.map((s) => [s.speaker, s.startTime])).toEqual([['Speaker A', 1], ['Speaker A (part 2)', 599]]);
  });

  it('sends keywords to gpt-transcribe and spans the window with plain text', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { text: 'Hello world' }));
    const segs = await openaiStt.transcribe({
      wavPath, model: 'gpt-transcribe', config: cfg({ openaiApiKey: 'k', openaiSttLanguage: 'hi', openaiSttPrompt: 'MeetMind, Priya' }),
    }, { fetchImpl, ...chunked });
    const form = formOf(fetchImpl);
    expect(form.get('response_format')).toBe('json');
    expect(form.getAll('keywords[]')).toEqual(['MeetMind', 'Priya']);
    expect(form.getAll('languages[]')).toEqual(['hi']);
    expect(segs).toEqual([{ speaker: 'Speaker 1', text: 'Hello world', startTime: 0, endTime: 60 }]);
  });
});

describe('ElevenLabs STT', () => {
  it('uploads with diarization and code-switching, and groups words by speaker', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { words: [
      { text: 'Hello', start: 0, end: 0.4, type: 'word', speaker_id: 'speaker_0' },
      { text: ' ', start: 0.4, end: 0.5, type: 'spacing', speaker_id: 'speaker_0' },
      { text: 'team.', start: 0.5, end: 0.9, type: 'word', speaker_id: 'speaker_0' },
      { text: 'Haan', start: 1, end: 1.3, type: 'word', speaker_id: 'speaker_1' },
    ] }));
    const segs = await elevenlabs.transcribe({
      wavPath, model: 'scribe_v3', config: cfg({ elevenlabsApiKey: 'k', elevenlabsLanguage: 'eng+hin', elevenlabsKeyterms: 'MeetMind' }),
    }, { fetchImpl });
    expect(segs.map((s) => [s.speaker, s.text])).toEqual([['Speaker 1', 'Hello team.'], ['Speaker 2', 'Haan']]);
    expect(headersOf(fetchImpl)['xi-api-key']).toBe('k');
    const form = formOf(fetchImpl);
    expect(form.get('model_id')).toBe('scribe_v3');
    expect(form.get('diarize')).toBe('true');
    expect(form.get('language_code')).toBe('eng');
    expect(form.getAll('secondary_language_codes')).toEqual(['hin']);
    expect(form.getAll('keyterms')).toEqual(['MeetMind']);
  });
});

describe('Speechmatics STT', () => {
  it('creates a job, polls it and reads json-v2 words with speakers', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(201, { id: 'job1' }))
      .mockResolvedValueOnce(fakeResponse(200, { job: { status: 'running' } }))
      .mockResolvedValueOnce(fakeResponse(200, { job: { status: 'done' } }))
      .mockResolvedValueOnce(fakeResponse(200, { results: [
        { type: 'word', start_time: 0, end_time: 0.4, alternatives: [{ content: 'Hello', speaker: 'S1' }] },
        { type: 'punctuation', start_time: 0.4, end_time: 0.4, attaches_to: 'previous', alternatives: [{ content: '.', speaker: 'S1' }] },
        { type: 'word', start_time: 1, end_time: 1.3, alternatives: [{ content: 'Vanakkam', speaker: 'S2' }] },
      ] }));
    const segs = await speechmatics.transcribe({
      wavPath, model: 'enhanced', config: cfg({ speechmaticsApiKey: 'k', speechmaticsLanguage: 'en_ta', speechmaticsRegion: 'us1', speechmaticsVocab: 'MeetMind' }),
    }, { fetchImpl, ...noSleep });
    expect(segs.map((s) => [s.speaker, s.text])).toEqual([['Speaker 1', 'Hello.'], ['Speaker 2', 'Vanakkam']]);
    expect(urlOf(fetchImpl)).toBe('https://us1.asr.api.speechmatics.com/v2/jobs');
    expect(JSON.parse(String(formOf(fetchImpl).get('config')))).toEqual({
      type: 'transcription',
      transcription_config: { language: 'en_ta', model: 'enhanced', diarization: 'speaker', additional_vocab: [{ content: 'MeetMind' }] },
    });
    expect(urlOf(fetchImpl, 3)).toBe('https://us1.asr.api.speechmatics.com/v2/jobs/job1/transcript?format=json-v2');
  });

  it('forces multi for Melia and reports rejected jobs', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(201, { id: 'job2' }))
      .mockResolvedValueOnce(fakeResponse(200, { job: { status: 'rejected', errors: [{ message: 'bad audio' }] } }));
    await expect(speechmatics.transcribe({
      wavPath, model: 'melia-1', config: cfg({ speechmaticsApiKey: 'k', speechmaticsLanguage: 'en', speechmaticsVocab: 'X' }),
    }, { fetchImpl, ...noSleep })).rejects.toThrow(/rejected the job: bad audio/);
    expect(JSON.parse(String(formOf(fetchImpl).get('config'))).transcription_config).toEqual({ language: 'multi', model: 'melia-1', diarization: 'speaker' });
  });
});

describe('Gladia STT', () => {
  it('uploads, starts a code-switching job, polls and reads utterances', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(200, { audio_url: 'https://gladia/audio/1' }))
      .mockResolvedValueOnce(fakeResponse(201, { id: 'g1' }))
      .mockResolvedValueOnce(fakeResponse(200, { status: 'processing' }))
      .mockResolvedValueOnce(fakeResponse(200, { status: 'done', result: { transcription: { utterances: [
        { start: 0, end: 1, text: 'Hello', speaker: 0 },
        { start: 1, end: 2, text: 'Namaskaram', speaker: 1 },
      ] } } }));
    const segs = await gladia.transcribe({
      wavPath, model: 'solaria-1', config: cfg({ gladiaApiKey: 'k', gladiaLanguages: 'en,ml' }),
    }, { fetchImpl, ...noSleep });
    expect(segs.map((s) => [s.speaker, s.text])).toEqual([['Speaker 1', 'Hello'], ['Speaker 2', 'Namaskaram']]);
    expect(urlOf(fetchImpl)).toBe('https://api.gladia.io/v2/upload');
    expect(formOf(fetchImpl).get('audio')).toBeTruthy();
    expect(headersOf(fetchImpl)['x-gladia-key']).toBe('k');
    expect(bodyOf(fetchImpl, 1)).toEqual({
      audio_url: 'https://gladia/audio/1', model: 'solaria-1', diarization: true,
      language_config: { languages: ['en', 'ml'], code_switching: true },
    });
    expect(urlOf(fetchImpl, 2)).toBe('https://api.gladia.io/v2/pre-recorded/g1');
  });
});

describe('Rev.ai STT', () => {
  it('submits a job, polls it and reads monologues', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(200, { id: 'r1', status: 'in_progress' }))
      .mockResolvedValueOnce(fakeResponse(200, { status: 'transcribed' }))
      .mockResolvedValueOnce(fakeResponse(200, { monologues: [
        { speaker: 0, elements: [
          { type: 'text', value: 'Hi', ts: 0, end_ts: 0.3 },
          { type: 'punct', value: ' ' },
          { type: 'text', value: 'all', ts: 0.4, end_ts: 0.6 },
          { type: 'punct', value: '.' },
        ] },
        { speaker: 1, elements: [{ type: 'text', value: 'Thanks', ts: 1, end_ts: 1.4 }] },
      ] }));
    const segs = await revai.transcribe({ wavPath, model: 'machine', config: cfg({ revaiApiKey: 'k', revaiLanguage: 'hi' }) }, { fetchImpl, ...noSleep });
    expect(segs).toEqual([
      { speaker: 'Speaker 1', text: 'Hi all.', startTime: 0, endTime: 0.6 },
      { speaker: 'Speaker 2', text: 'Thanks', startTime: 1, endTime: 1.4 },
    ]);
    expect(JSON.parse(String(formOf(fetchImpl).get('options')))).toEqual({ language: 'hi' });
    expect(headersOf(fetchImpl, 2).Accept).toBe('application/vnd.rev.transcript.v1.0+json');
  });
});

describe('Mistral Voxtral STT', () => {
  it('sends diarization with segment timestamps and context terms', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { segments: [
      { text: 'Bonjour', start: 0, end: 1, speaker_id: 'speaker_2' },
      { text: 'Hello', start: 1, end: 2, speaker_id: 'speaker_0' },
    ] }));
    const segs = await voxtral.transcribe({
      wavPath, model: 'voxtral-small-transcribe-3-0', config: cfg({ mistralApiKey: 'k', voxtralContext: 'MeetMind' }),
    }, { fetchImpl, ...chunked });
    expect(segs.map((s) => s.speaker)).toEqual(['Speaker 1', 'Speaker 2']);
    const form = formOf(fetchImpl);
    expect(form.get('diarize')).toBe('true');
    expect(form.get('timestamp_granularities')).toBe('segment');
    expect(form.getAll('context_bias')).toEqual(['MeetMind']);
  });
});

describe('Azure AI Speech STT', () => {
  it('posts to the regional fast-transcription endpoint and converts milliseconds', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { phrases: [
      { speaker: 1, offsetMilliseconds: 1500, durationMilliseconds: 2000, text: 'Shall we begin?' },
    ] }));
    const segs = await azure.transcribe({
      wavPath, model: 'fast', config: cfg({ azureSpeechKey: 'k', azureSpeechRegion: 'CentralIndia', azureSpeechLocales: 'en-IN,ml-IN' }),
    }, { fetchImpl, ...chunked });
    expect(segs).toEqual([{ speaker: 'Speaker 1', text: 'Shall we begin?', startTime: 1.5, endTime: 3.5 }]);
    expect(urlOf(fetchImpl)).toBe('https://centralindia.api.cognitive.microsoft.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15');
    expect(headersOf(fetchImpl)['Ocp-Apim-Subscription-Key']).toBe('k');
    expect(JSON.parse(String(formOf(fetchImpl).get('definition')))).toMatchObject({ locales: ['en-IN', 'ml-IN'], diarization: { enabled: true } });
  });

  it('validates the region and tests the key with a token exchange', async () => {
    await expect(azure.test({ config: cfg({ azureSpeechKey: 'k', azureSpeechRegion: 'https://x' }), model: 'fast' })).rejects.toThrow(/region/);
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(401, ''));
    await expect(azure.test({ config: cfg({ azureSpeechKey: 'k', azureSpeechRegion: 'eastus' }), model: 'fast' }, { fetchImpl })).rejects.toThrow(/rejected the key \(401\)/);
    expect(urlOf(fetchImpl)).toBe('https://eastus.api.cognitive.microsoft.com/sts/v1.0/issueToken');
  });
});

it('registers every new speech-to-text provider', () => {
  for (const id of ['deepgram', 'openai', 'elevenlabs', 'speechmatics', 'gladia', 'revai', 'voxtral', 'azure']) {
    expect(sttRegistry.has(id)).toBe(true);
  }
});
