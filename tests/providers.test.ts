import { describe, it, expect, vi, type Mock } from 'vitest';
import assemblyai from '../electron/providers/stt/assemblyai';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEFAULT_LLM, DEFAULT_STT, sttRegistry, llmRegistry, describeProviders, providerConfigKeys, deprecatedModelMaps } from '../electron/providers/index';
import { createRegistry, type Registry } from '../electron/providers/registry';
import type { Config, ProviderDescriptor } from '../electron/shared';
import * as wav from '../electron/providers/shared/wav';
import googleStt from '../electron/providers/stt/google';
import sarvamStt from '../electron/providers/stt/sarvam';
import groqStt from '../electron/providers/stt/groq';
import groqLlm from '../electron/providers/llm/groq';
import claudeLlm from '../electron/providers/llm/claude';
import geminiLlm from '../electron/providers/llm/gemini';
import { readEvents } from '../electron/providers/shared/sse';
import { generateNotes } from '../electron/services/notes';
import { migrateLegacyModels, migrateProviderModels } from '../electron/utils/configMigration';
import { PROVIDER_GROUPS, isProviderConfigured, needsApiKey } from '../renderer/lib/providers';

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

/** The init argument of a mocked fetch's n-th call. */
const initOf = (fetchImpl: FetchMock, n = 0): RequestInit => fetchImpl.mock.calls[n]?.[1] ?? {};

/** The parsed JSON body of a mocked fetch's n-th call. */
const bodyOf = (fetchImpl: FetchMock, n = 0) => JSON.parse(String(initOf(fetchImpl, n).body));

/**
 * A 200 server-sent-events response, split across chunks to exercise buffering.
 * `done` ends it with the OpenAI-style `data: [DONE]` sentinel.
 */
function fakeStream(events: Array<Record<string, unknown>>, { done = false } = {}): Response {
  const sse = events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('')
    + (done ? 'data: [DONE]\n\n' : '');
  const bytes = new TextEncoder().encode(sse);
  const mid = Math.floor(bytes.length / 2);
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, mid));
        controller.enqueue(bytes.slice(mid));
        controller.close();
      },
    }),
  } as unknown as Response;
}

/** Stream events for a Claude reply made of the given content blocks. */
function claudeEvents(blocks: Array<{ type: string; text?: string }>, stopReason = 'end_turn', stopDetails: unknown = null): Array<Record<string, unknown>> {
  return [
    { type: 'message_start', message: { content: [] } },
    ...blocks.flatMap((b, index): Array<Record<string, unknown>> => b.type === 'text'
      ? [
        { type: 'content_block_start', index, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index, delta: { type: 'text_delta', text: b.text } },
        { type: 'content_block_stop', index },
      ]
      : [
        { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } },
        { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: 'hmm' } },
        { type: 'content_block_stop', index },
      ]),
    { type: 'message_delta', delta: { stop_reason: stopReason, stop_details: stopDetails } },
    { type: 'message_stop' },
  ];
}

describe('provider registry contract', () => {
  for (const [kind, registry] of [['stt', sttRegistry], ['llm', llmRegistry]] as Array<[string, Registry]>) {
    describe(kind, () => {
      it('has unique ids and a valid default model for every provider', () => {
        const ids = registry.list().map((p) => p.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const p of registry.list()) {
          if (p.customModelOnly) {
            // The user types the model (local and custom servers): no curated list, no default.
            expect(p.models).toEqual([]);
            expect(p.defaultModel).toBe('');
            expect(p.allowCustomModel).toBe(true);
          } else {
            expect(p.models.some((m) => m.id === p.defaultModel)).toBe(true);
          }
          expect(p.credentials.some((f) => f.required)).toBe(true);
          for (const f of p.credentials) expect(f.configKey).toBeTruthy();
        }
      });

      it('puts every provider under a Settings heading', () => {
        const groups = PROVIDER_GROUPS[kind as 'stt' | 'llm'].map((g) => g.id);
        for (const p of registry.list()) expect(groups).toContain(p.group);
      });

      it('implements listModels exactly when canListModels is set', () => {
        for (const p of registry.list()) {
          expect(typeof p.listModels === 'function').toBe(Boolean(p.canListModels));
        }
      });

      it('keeps older models unique and separate from current models', () => {
        for (const p of registry.list()) {
          const older = (p.olderModels || []).map((m) => m.id);
          expect(new Set(older).size).toBe(older.length);
          for (const id of older) {
            expect(p.models.some((m) => m.id === id)).toBe(false);
          }
        }
      });
    });
  }

  it('counts a local server URL default as configured, and keyless providers as needing no key', () => {
    const { llm } = describeProviders();
    const ollama = llm.find((p) => p.id === 'ollama')!;
    const custom = llm.find((p) => p.id === 'custom')!;
    expect(isProviderConfigured(ollama, {})).toBe(true);
    expect(needsApiKey(ollama)).toBe(false);
    expect(isProviderConfigured(custom, {})).toBe(false);
    expect(isProviderConfigured(custom, { customLlmBaseUrl: 'http://localhost:8000/v1' })).toBe(true);
    expect(needsApiKey(llm.find((p) => p.id === 'openai'))).toBe(true);
  });

  it('includes Groq for both STT and LLM', () => {
    expect(sttRegistry.has('groq')).toBe(true);
    expect(llmRegistry.has('groq')).toBe(true);
  });

  it('includes Claude in the LLM registry', () => {
    expect(llmRegistry.has('claude')).toBe(true);
  });

  it('serializes descriptors without functions', () => {
    const json = JSON.parse(JSON.stringify(describeProviders()));
    expect(json.stt.length).toBe(sttRegistry.list().length);
    expect(JSON.stringify(describeProviders())).not.toContain('_internals');
    for (const p of [...describeProviders().stt, ...describeProviders().llm]) {
      for (const v of Object.values(p)) expect(typeof v).not.toBe('function');
    }
  });

  it('shares one key between STT and LLM for Groq, OpenAI and Mistral without duplicating it', () => {
    const keys = providerConfigKeys().map((k) => k.configKey);
    for (const key of ['groqApiKey', 'openaiApiKey', 'mistralApiKey']) {
      expect(keys.filter((k) => k === key)).toHaveLength(1);
    }
  });

  it('keeps the defaults for new installs (AssemblyAI, OpenRouter Free)', () => {
    expect(sttRegistry.defaultId()).toBe(DEFAULT_STT.provider);
    expect(DEFAULT_STT).toEqual({ provider: 'assemblyai', model: 'assemblyai-stt-3-7' });
    const stt = sttRegistry.get(DEFAULT_STT.provider);
    expect(stt.defaultModel).toBe(DEFAULT_STT.model);
    expect(stt.models.find((m) => m.id === DEFAULT_STT.model)?.suggested?.name).toBe('AssemblyAI');
    expect(llmRegistry.defaultId()).toBe(DEFAULT_LLM.provider);
    expect(DEFAULT_LLM).toEqual({ provider: 'openrouter', model: 'openrouter/free' });
    // The default is a real curated model, offered as a Suggested pick, so Settings shows it as one.
    const model = llmRegistry.get(DEFAULT_LLM.provider).models.find((m) => m.id === DEFAULT_LLM.model);
    expect(model?.suggested?.name).toBe('OpenRouter Free');
    expect(llmRegistry.resolveModel(llmRegistry.get(DEFAULT_LLM.provider), DEFAULT_LLM.model)).toBe(DEFAULT_LLM.model);
  });

  it('falls back to the first provider when the default id is not registered', () => {
    const reg = createRegistry('llm', ['generate', 'test'], { defaultId: 'missing' });
    reg.register({ id: 'a', name: 'A', credentials: [], models: [], defaultModel: 'm', generate() {}, test() {} });
    expect(reg.defaultId()).toBe('a');
  });

  it('offers the transcription Suggested picks as curated models: AssemblyAI first, then Groq Whisper', () => {
    const picks = describeProviders().stt
      .flatMap((p) => p.models.filter((m) => m.suggested).map((m) => ({ provider: p.id, model: m.id, ...m.suggested! })))
      .sort((a, b) => a.order - b.order);
    expect(picks.map((s) => [s.provider, s.model, s.name])).toEqual([
      ['assemblyai', 'assemblyai-stt-3-7', 'AssemblyAI'],
      ['groq', 'whisper-large-v3-turbo', 'Groq Whisper'],
    ]);
    // Groq doesn't label speakers, and its card must say so.
    expect(sttRegistry.get('groq').capabilities?.diarization).toBe(false);
    expect(picks[1].description).toMatch(/does not label speakers/);
  });

  it('offers the Suggested picks as curated models: OpenRouter Free first, then the Gemini free tier', () => {
    const picks = describeProviders().llm
      .flatMap((p) => p.models.filter((m) => m.suggested).map((m) => ({ provider: p.id, model: m.id, ...m.suggested! })))
      .sort((a, b) => a.order - b.order);
    expect(picks.map((s) => [s.provider, s.model, s.name])).toEqual([
      ['openrouter', 'openrouter/free', 'OpenRouter Free'],
      ['gemini', 'gemini-4-hydrogen', 'Gemini free tier'],
    ]);
    for (const s of picks) expect(s.description.length).toBeGreaterThan(20);
  });

  it('rejects incomplete and duplicate providers', () => {
    const reg = createRegistry('llm', ['generate', 'test']);
    expect(() => reg.register({ id: 'x' } as ProviderDescriptor)).toThrow(/missing/);
    const ok = { id: 'x', name: 'X', credentials: [], models: [], defaultModel: 'm', generate() {}, test() {} };
    reg.register(ok);
    expect(() => reg.register(ok)).toThrow(/Duplicate/);
  });

  it('resolves models against the curated and older lists unless custom IDs are allowed', () => {
    const strict = sttRegistry.get('assemblyai');
    expect(sttRegistry.resolveModel(strict, 'nope')).toBe(strict.defaultModel);
    expect(sttRegistry.resolveModel(strict, 'universal-3-5-pro')).toBe('universal-3-5-pro');
    expect(sttRegistry.resolveModel(strict, 'universal-2')).toBe('universal-2');
    const google = sttRegistry.get('google');
    expect(sttRegistry.resolveModel(google, 'chirp_2')).toBe('chirp_2');
    expect(sttRegistry.resolveModel(google, 'latest_long')).toBe('latest_long');
    const open = llmRegistry.get('groq');
    expect(llmRegistry.resolveModel(open, 'my/custom-model')).toBe('my/custom-model');
    expect(llmRegistry.resolveModel(open, '')).toBe(open.defaultModel);
  });

  it('registers provider options alongside credentials without duplicating keys', () => {
    const keys = providerConfigKeys().map((k) => k.configKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining([
      'sarvamMode', 'sarvamKeyterms', 'assemblyAiKeyterms', 'googleCloudLocation',
      'geminiThinkingLevel', 'claudeEffort', 'groqReasoningEffort',
      'openaiApiKey', 'mistralApiKey', 'ollamaBaseUrl', 'deepgramApiKey', 'azureSpeechRegion',
    ]));
  });

  it('does not expose rolling -latest aliases on Gemini', () => {
    expect(llmRegistry.get('gemini').latestModels).toBeUndefined();
  });
});

describe('wav chunk planning', () => {
  it('covers the duration with overlap and no empty tail chunk', () => {
    expect(wav.planChunks(120, 55, 5)).toEqual([
      { start: 0, end: 55 }, { start: 50, end: 105 }, { start: 100, end: 120 },
    ]);
    expect(wav.planChunks(30, 600, 2)).toEqual([{ start: 0, end: 30 }]);
  });
});

describe('Groq STT', () => {
  it('parses verbose_json segments with an offset', () => {
    const segs = groqStt._internals!.parseGroqSegments(
      { segments: [{ start: 1, end: 2, text: ' Hi ' }, { start: 2, end: 3, text: '  ' }] }, 600
    );
    expect(segs).toEqual([{ speaker: 'Speaker 1', text: 'Hi', startTime: 601, endTime: 602 }]);
  });

  it('transcribes chunks with optional language and prompt, offsets timestamps and retries after a 429', async () => {
    const file = path.join(os.tmpdir(), `meetmind-groq-${Date.now()}.wav`);
    fs.writeFileSync(file, Buffer.alloc(10));
    const responses = [
      fakeResponse(429, { error: { message: 'rate limit' } }, { 'retry-after': '1' }),
      fakeResponse(200, { segments: [{ start: 0, end: 5, text: 'first' }] }),
      fakeResponse(200, { segments: [{ start: 0, end: 5, text: 'second' }] }),
    ];
    const fetchImpl = vi.fn<typeof fetch>(async () => responses.shift()!);
    const sleepImpl = vi.fn(async () => {});

    try {
      const segments = await groqStt.transcribe(
        {
          wavPath: file,
          model: 'whisper-large-v3-turbo',
          config: { groqApiKey: 'gsk_x', groqSttLanguage: 'en', groqSttPrompt: 'MeetMind' },
        },
        { fetchImpl, sleepImpl, durationSeconds: 900, extractChunk: () => Buffer.alloc(4) }
      );
      expect(segments.map((s) => s.text)).toEqual(['first', 'second']);
      expect(segments[1].startTime).toBeCloseTo(598); // second chunk starts at 600 - 2s overlap
      expect(sleepImpl).toHaveBeenCalledWith(1000);
      const init = initOf(fetchImpl);
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gsk_x');
      const form = init.body as FormData;
      expect(form.get('model')).toBe('whisper-large-v3-turbo');
      expect(form.get('language')).toBe('en');
      expect(form.get('prompt')).toBe('MeetMind');
    } finally {
      fs.unlinkSync(file);
    }
  });

  it('verifies custom STT model presence during test()', async () => {
    const fetchImpl = async () => fakeResponse(200, { data: [{ id: 'whisper-large-v3-turbo' }] });
    await expect(
      groqStt.test({ config: { groqApiKey: 'gsk_x' }, model: 'whisper-large-v3-turbo' }, { fetchImpl })
    ).resolves.toBeUndefined();
    await expect(
      groqStt.test({ config: { groqApiKey: 'gsk_x' }, model: 'missing-model' }, { fetchImpl })
    ).rejects.toThrow(/not found/);
  });

  it('requires an API key', async () => {
    await expect(groqStt.transcribe({ wavPath: 'x', model: 'm', config: {} })).rejects.toThrow(/API key/);
  });
});

/** OpenAI-compatible chat-completion chunks streaming the given text pieces. */
function groqChunks(pieces: string[]) {
  return [
    { choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] },
    ...pieces.map((content) => ({ choices: [{ index: 0, delta: { content } }] })),
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ];
}

describe('SSE reader', () => {
  it('yields JSON events across chunk boundaries and stops at [DONE]', async () => {
    const events: unknown[] = [];
    for await (const e of readEvents(fakeStream([{ type: 'a', n: 1 }, { type: 'b', n: 2 }], { done: true }).body!)) {
      events.push(e);
    }
    expect(events).toEqual([{ type: 'a', n: 1 }, { type: 'b', n: 2 }]);
  });
});

describe('AssemblyAI STT', () => {
  const options = (model: string, extra: { prompt?: string; keyterms?: string; language?: string } = {}) =>
    assemblyai._requestOptions!({ wavPath: 'a.wav', model, ...extra });

  it('defaults to AssemblyAI STT 3.7 while keeping Universal-3.5 Pro and Universal-2 selectable', () => {
    expect(assemblyai.defaultModel).toBe('assemblyai-stt-3-7');
    expect(sttRegistry.resolveModel(assemblyai, '')).toBe('assemblyai-stt-3-7');
    expect(sttRegistry.resolveModel(assemblyai, 'universal-3-5-pro')).toBe('universal-3-5-pro');
    expect(sttRegistry.resolveModel(assemblyai, 'universal-2')).toBe('universal-2');
    expect(assemblyai._deprecatedModels?.['universal-3-pro']).toBe('assemblyai-stt-3-7');
  });

  it('lets STT 3.7 and Universal-3.5 Pro detect the language, falling back to Universal-2', () => {
    const o37 = options('assemblyai-stt-3-7');
    expect(o37.speech_models).toEqual(['assemblyai-stt-3-7', 'universal-2']);
    expect(o37.language_detection).toBe(true);
    expect(o37.language_codes).toBeUndefined();
    expect(o37.speaker_labels).toBe(true);

    const o35 = options('universal-3-5-pro');
    expect(o35.speech_models).toEqual(['universal-3-5-pro', 'universal-2']);
    expect(o35.language_detection).toBe(true);
  });

  it('uses language detection by default on Universal-2, or an explicit language when chosen', () => {
    expect(options('universal-2')).toMatchObject({ speech_models: ['universal-2'], language_detection: true });
    expect(options('universal-2', { language: 'en' })).toMatchObject({ speech_models: ['universal-2'], language_code: 'en' });
    expect(options('universal-2', { language: 'en,ml' })).toMatchObject({ speech_models: ['universal-2'], language_codes: ['en', 'ml'] });
  });

  it('parses keyterms_prompt and gates prompt appropriately across models', () => {
    const o37 = options('assemblyai-stt-3-7', { prompt: '  Weekly standup ', keyterms: 'Kubernetes, MeetMind, Kubernetes\nAPI' });
    expect(o37.prompt).toBe('Weekly standup');
    expect(o37.keyterms_prompt).toEqual(['Kubernetes', 'MeetMind', 'API']);

    const o2 = options('universal-2', { prompt: 'Ignored on Universal-2', keyterms: 'MeetMind' });
    expect(o2.prompt).toBeUndefined();
    expect(o2.keyterms_prompt).toEqual(['MeetMind']);
  });
});

describe('Sarvam STT', () => {
  it('defaults to Saaras v4, gates keyterms to v4, and keeps Saaras v3 older', () => {
    expect(sarvamStt.defaultModel).toBe('saaras:v4');
    expect(sarvamStt.olderModels?.some((m) => m.id === 'saaras:v3')).toBe(true);

    const v4 = sarvamStt._requestOptions!({ wavPath: 'a.wav', model: 'saaras:v4', keyterms: 'MeetMind, UPI, MeetMind' });
    expect(v4).toMatchObject({ model: 'saaras:v4', mode: 'codemix', language_code: 'unknown', with_diarization: true });
    expect(v4.keyterms).toEqual(['MeetMind', 'UPI']);

    const v3 = sarvamStt._requestOptions!({ wavPath: 'a.wav', model: 'saaras:v3', keyterms: 'MeetMind' });
    expect(v3.model).toBe('saaras:v3');
    expect(v3.keyterms).toBeUndefined();
  });
});

describe('Google Cloud STT', () => {
  it('defaults to Chirp 3 on us multi-region with auto language & diarization, keeping Chirp 2 & Latest Long', () => {
    expect(googleStt.defaultModel).toBe('chirp_3');
    expect(googleStt.olderModels?.map((m) => m.id)).toEqual(['chirp_2', 'latest_long']);

    const chirp3 = googleStt._requestOptions!({ wavPath: 'a.wav', model: 'chirp_3', language: 'auto' });
    expect(chirp3).toMatchObject({
      location: 'us',
      model: 'chirp_3',
      languageCodes: ['auto'],
      features: { enableAutomaticPunctuation: true, enableWordTimeOffsets: true, diarizationConfig: {} },
    });

    const chirp2 = googleStt._requestOptions!({ wavPath: 'a.wav', model: 'chirp_2', language: 'auto' });
    expect(chirp2).toMatchObject({
      location: 'us',
      model: 'chirp_2',
      languageCodes: ['en-US', 'ml-IN'],
    });
    expect((chirp2.features as Record<string, unknown>).diarizationConfig).toBeUndefined();
  });
});

describe('Groq LLM', () => {
  const base = { systemPrompt: 's', userPrompt: 'u', model: 'openai/gpt-oss-120b', config: { groqApiKey: 'k' } };

  it('streams deltas to onText and returns the trimmed text', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeStream(groqChunks([' # No', 'tes\n\nBody ']), { done: true }));
    const deltas: string[] = [];
    const text = await groqLlm.generate({ ...base, onText: (d) => deltas.push(d) }, { fetchImpl });
    expect(text).toBe('# Notes\n\nBody');
    expect(deltas).toEqual([' # No', 'tes\n\nBody ']);
    expect(bodyOf(fetchImpl).stream).toBe(true);
    expect(bodyOf(fetchImpl).reasoning_format).toBe('parsed');
  });

  it('handles reasoning effort safely across GPT-OSS, Qwen 3.8, and Enterprise Llama 3.x', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeStream(groqChunks(['ok']), { done: true }));
    await groqLlm.generate(
      { ...base, model: 'openai/gpt-oss-120b', config: { groqApiKey: 'k', groqReasoningEffort: 'none' } },
      { fetchImpl }
    );
    expect(bodyOf(fetchImpl, 0).reasoning_effort).toBe('low');
    expect(bodyOf(fetchImpl, 0).reasoning_format).toBe('parsed');

    await groqLlm.generate(
      { ...base, model: 'qwen/qwen3.8-27b', config: { groqApiKey: 'k', groqReasoningEffort: 'none' } },
      { fetchImpl }
    );
    expect(bodyOf(fetchImpl, 1).reasoning_effort).toBe('none');
    expect(bodyOf(fetchImpl, 1).reasoning_format).toBe('parsed');

    await groqLlm.generate(
      { ...base, model: 'llama-3.3-70b-versatile', config: { groqApiKey: 'k', groqReasoningEffort: 'high' } },
      { fetchImpl }
    );
    expect(bodyOf(fetchImpl, 2).reasoning_effort).toBeUndefined();
    expect(bodyOf(fetchImpl, 2).reasoning_format).toBeUndefined();
  });

  it('uses max_completion_tokens and low/none effort in test()', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeResponse(200, { choices: [{ message: { content: 'OK' } }] }));
    await groqLlm.test({ config: { groqApiKey: 'k' }, model: 'openai/gpt-oss-120b' }, { fetchImpl });
    const body = bodyOf(fetchImpl);
    expect(body.max_completion_tokens).toBe(64);
    expect(body.max_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBe('low');
    expect(body.reasoning_format).toBe('parsed');
  });

  it('asks again without streaming when a model refuses to stream JSON', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(fakeResponse(400, { error: { message: 'response_format does not support streaming' } }))
      .mockResolvedValueOnce(fakeResponse(200, { choices: [{ message: { content: '{"a":1}' } }] }));
    expect(await groqLlm.generate({ ...base, json: true }, { fetchImpl })).toBe('{"a":1}');
    expect(bodyOf(fetchImpl, 1).stream).toBeUndefined();
  });

  it('throws an error sent mid-stream', async () => {
    const fetchImpl = async () => fakeStream([{ error: { message: 'boom', type: 'internal_server_error' } }]);
    await expect(groqLlm.generate(base, { fetchImpl })).rejects.toThrow(/Groq error \(stream\): boom/);
  });

  it('sends json_object only in JSON mode', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeStream(groqChunks([' {"a":1} ']), { done: true }));

    expect(await groqLlm.generate({ ...base, json: true }, { fetchImpl })).toBe('{"a":1}');
    expect(bodyOf(fetchImpl, 0).response_format).toEqual({ type: 'json_object' });

    await groqLlm.generate({ ...base, json: false }, { fetchImpl });
    expect(bodyOf(fetchImpl, 1).response_format).toBeUndefined();
  });

  it('maps token-limit errors to an actionable message', async () => {
    const fetchImpl = async () => fakeResponse(413, { error: { message: 'too large' } });
    await expect(
      groqLlm.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: { groqApiKey: 'k' } }, { fetchImpl })
    ).rejects.toThrow(/tokens-per-minute/);
  });
});

describe('Gemini LLM', () => {
  /** Stand-in for @google/genai streaming the given text pieces. */
  interface SdkCalls {
    apiKey?: string;
    httpOptions?: unknown;
    opts?: unknown;
    prompt?: unknown;
  }

  interface StreamParams {
    model: string;
    contents: unknown;
    config?: { systemInstruction?: unknown; responseMimeType?: unknown; thinkingConfig?: unknown };
  }

  function fakeSdk(pieces: string[], calls: SdkCalls, last: object = {}) {
    return {
      GoogleGenAI: class {
        constructor({ apiKey, httpOptions }: { apiKey: string; httpOptions?: unknown }) {
          calls.apiKey = apiKey;
          calls.httpOptions = httpOptions;
        }
        models = {
          async generateContentStream({ model, contents, config }: StreamParams) {
            calls.prompt = contents;
            calls.opts = {
              model,
              systemInstruction: config?.systemInstruction,
              responseMimeType: config?.responseMimeType,
              thinkingConfig: config?.thinkingConfig,
            };
            return (async function* () {
              for (const p of pieces) yield { text: p };
              if (!pieces.length) yield { text: undefined, ...last };
            })();
          },
          async generateContent({ model, contents, config }: StreamParams) {
            calls.prompt = contents;
            calls.opts = { model, thinkingConfig: config?.thinkingConfig };
            return { text: 'OK' };
          },
        };
      },
    };
  }

  it('uses v1beta, streams deltas to onText, and tunes thinkingLevel on Gemini 4', async () => {
    const calls: SdkCalls = {};
    const deltas: string[] = [];
    const text = await geminiLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'gemini-4-hydrogen', json: true, config: { geminiApiKey: 'g' }, onText: (d) => deltas.push(d) },
      { sdk: fakeSdk(['# Notes', '', '\n\nBody '], calls) }
    );
    expect(text).toBe('# Notes\n\nBody');
    expect(deltas).toEqual(['# Notes', '\n\nBody ']);
    expect(calls).toMatchObject({
      apiKey: 'g',
      httpOptions: { apiVersion: 'v1beta' },
      prompt: 'u',
      opts: {
        model: 'gemini-4-hydrogen',
        systemInstruction: 's',
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: 'MEDIUM' },
      },
    });
  });

  it('clamps thinkingLevel safely per Gemini model family and omits it for auto on custom -latest aliases', async () => {
    const calls: SdkCalls = {};
    await geminiLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'gemini-4-argon', config: { geminiApiKey: 'g', geminiThinkingLevel: 'xhigh' } },
      { sdk: fakeSdk(['ok'], calls) }
    );
    expect(calls.opts).toMatchObject({ thinkingConfig: { thinkingLevel: 'HIGH' } });

    await geminiLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'gemini-4-hydrogen', config: { geminiApiKey: 'g', geminiThinkingLevel: 'minimal' } },
      { sdk: fakeSdk(['ok'], calls) }
    );
    expect(calls.opts).toMatchObject({ thinkingConfig: { thinkingLevel: 'LOW' } });

    await geminiLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'gemini-flash-latest', config: { geminiApiKey: 'g', geminiThinkingLevel: 'auto' } },
      { sdk: fakeSdk(['ok'], calls) }
    );
    expect((calls.opts as { thinkingConfig?: unknown }).thinkingConfig).toBeUndefined();
  });

  it('uses LOW thinking in test() for Gemini 4 and omits it on custom -latest aliases', async () => {
    const calls: SdkCalls = {};
    await geminiLlm.test({ config: { geminiApiKey: 'g' }, model: 'gemini-4-hydrogen' }, { sdk: fakeSdk(['OK'], calls) });
    expect(calls.httpOptions).toEqual({ apiVersion: 'v1beta' });
    expect(calls.opts).toMatchObject({ model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: 'LOW' } });

    await geminiLlm.test({ config: { geminiApiKey: 'g' }, model: 'gemini-flash-latest' }, { sdk: fakeSdk(['OK'], calls) });
    expect((calls.opts as { thinkingConfig?: unknown }).thinkingConfig).toBeUndefined();
  });

  it('requires an API key', async () => {
    await expect(geminiLlm.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: {} })).rejects.toThrow(/API key/);
  });

  it("turns the SDK's nested JSON error into a readable message with its status", async () => {
    const body = JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
    const failing = {
      GoogleGenAI: class {
        models = {
          async generateContentStream(): Promise<never> {
            throw new Error(JSON.stringify({ error: { message: body } })); // streaming nests the body once more
          },
        };
      },
    };
    const err = await geminiLlm
      .generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: { geminiApiKey: 'g' } }, { sdk: failing })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('Gemini API error (400): API key not valid. Please pass a valid API key.');
    expect((err as Error & { status?: number }).status).toBe(400);
  });

  it('throws on an empty answer, naming why, so the fallback model runs', async () => {
    const blocked = fakeSdk([], {}, { promptFeedback: { blockReason: 'SAFETY' } });
    await expect(
      geminiLlm.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: { geminiApiKey: 'g' } }, { sdk: blocked })
    ).rejects.toThrow('Gemini returned no text (SAFETY)');
  });
});

describe('Claude LLM', () => {
  it('streams /v1/messages with 128K output cap on Claude 5.x and returns trimmed text', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      fakeStream(claudeEvents([{ type: 'text', text: '  # Notes\n\nBody  ' }]))
    );
    const result = await claudeLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'claude-fable-5-2', config: { claudeApiKey: 'sk-ant-x', claudeEffort: 'medium' } },
      { fetchImpl }
    );
    expect(result).toBe('# Notes\n\nBody');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toContain('/v1/messages');
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-x');
    const body = bodyOf(fetchImpl);
    expect(body.system).toBe('s');
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(128000);
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body.temperature).toBeUndefined();
  });

  it('omits temperature for Claude 4.x/5.x and includes it with 8K limit for legacy Claude 3.x', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fakeStream(claudeEvents([{ type: 'text', text: 'ok' }])));
    await claudeLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'claude-3-5-sonnet-20241022', config: { claudeApiKey: 'sk-ant-x', claudeEffort: 'high' } },
      { fetchImpl }
    );
    const bodyLegacy = bodyOf(fetchImpl, 0);
    expect(bodyLegacy.temperature).toBe(0.3);
    expect(bodyLegacy.max_tokens).toBe(8192);
    expect(bodyLegacy.output_config).toBeUndefined();

    await claudeLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'claude-haiku-4-5', config: { claudeApiKey: 'sk-ant-x', claudeEffort: 'high' } },
      { fetchImpl }
    );
    const bodyHaiku45 = bodyOf(fetchImpl, 1);
    expect(bodyHaiku45.temperature).toBeUndefined();
    expect(bodyHaiku45.max_tokens).toBe(64000);
    expect(bodyHaiku45.output_config).toBeUndefined();

    await claudeLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'claude-opus-5-5', config: { claudeApiKey: 'sk-ant-x' } },
      { fetchImpl }
    );
    const body5 = bodyOf(fetchImpl, 2);
    expect(body5.temperature).toBeUndefined();
    expect(body5.max_tokens).toBe(128000);
    expect(body5.output_config).toBeUndefined();
  });

  const generateWith = (fetchImpl: typeof fetch) =>
    claudeLlm.generate({ systemPrompt: 's', userPrompt: 'u', model: 'claude-opus-5-5', config: { claudeApiKey: 'k' } }, { fetchImpl });

  it('passes text deltas, not thinking, to onText', async () => {
    const fetchImpl = async () =>
      fakeStream(claudeEvents([{ type: 'thinking' }, { type: 'text', text: '# Notes' }]));
    const deltas: string[] = [];
    await claudeLlm.generate(
      { systemPrompt: 's', userPrompt: 'u', model: 'claude-opus-5-5', config: { claudeApiKey: 'k' }, onText: (d) => deltas.push(d) },
      { fetchImpl }
    );
    expect(deltas).toEqual(['# Notes']);
  });

  it('skips thinking blocks and returns the text that follows', async () => {
    const fetchImpl = async () =>
      fakeStream(claudeEvents([{ type: 'thinking' }, { type: 'text', text: '# Notes' }]));
    await expect(generateWith(fetchImpl)).resolves.toBe('# Notes');
  });

  it('throws when the response has no text block', async () => {
    const fetchImpl = async () => fakeStream(claudeEvents([{ type: 'thinking' }]));
    await expect(generateWith(fetchImpl)).rejects.toThrow(/No response/);
  });

  it('throws instead of returning notes cut off at the output limit', async () => {
    const fetchImpl = async () => fakeStream(claudeEvents([{ type: 'text', text: '# Notes\n\n- half' }], 'max_tokens'));
    await expect(generateWith(fetchImpl)).rejects.toThrow(/output limit/);
  });

  it('reports a refusal with its reason', async () => {
    const fetchImpl = async () =>
      fakeStream(claudeEvents([], 'refusal', { type: 'refusal', category: 'cyber', explanation: null }));
    await expect(generateWith(fetchImpl)).rejects.toThrow(/declined.*cyber/);
  });

  it('maps an overloaded error sent mid-stream', async () => {
    const fetchImpl = async () =>
      fakeStream([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]);
    await expect(generateWith(fetchImpl)).rejects.toThrow(/overloaded \(529\)/);
  });

  it('maps rate-limit errors to an actionable message', async () => {
    const fetchImpl = async () => fakeResponse(429, { error: { message: 'rate limited' } });
    await expect(
      claudeLlm.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: { claudeApiKey: 'k' } }, { fetchImpl })
    ).rejects.toThrow(/rate-limited/);
  });

  it('requires an API key', async () => {
    await expect(
      claudeLlm.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm', config: {} })
    ).rejects.toThrow(/API key/);
  });
});

describe('generateNotes fallback', () => {
  const transcript = [{ speaker: 'Speaker 1', text: 'hello', startTime: 0 }];
  const baseConfig: Partial<Config> = {
    geminiApiKey: 'g', groqApiKey: 'k', noteOutputMode: 'markdown',
    llmProvider: 'groq', llmModels: {}, llmFallback: { provider: 'gemini', model: 'gemini-3.7-flash' },
  };

  it('uses the cross-provider fallback when the primary fails', async () => {
    const groq = llmRegistry.get('groq');
    const gemini = llmRegistry.get('gemini');
    const g1 = vi.spyOn(groq, 'generate').mockRejectedValue(new Error('429'));
    const g2 = vi.spyOn(gemini, 'generate').mockResolvedValue('# Title\n\nBody');
    try {
      const res = await generateNotes(transcript, baseConfig);
      expect(res.provider).toBe('gemini');
      expect(res.model).toBe('gemini-3.7-flash');
      expect(res.fallback!.primary.provider).toBe('groq');
      expect(res.notes._rawMarkdown).toContain('Body');
      expect(res.notes.title).toBe('Title');
    } finally {
      g1.mockRestore();
      g2.mockRestore();
    }
  });

  it('prompts with the meeting title and keeps it over the LLM title', async () => {
    const groq = llmRegistry.get('groq');
    const spy = vi.spyOn(groq, 'generate').mockResolvedValue('# Invented\n\nBody');
    try {
      const res = await generateNotes(transcript, baseConfig, { meetingTitle: 'Weekly Sync' });
      expect(spy.mock.calls[0]?.[0].userPrompt).toContain('"Weekly Sync"');
      expect(res.notes.title).toBe('Weekly Sync');
      expect(res.notes._rawMarkdown).toBe('# Weekly Sync\n\nBody');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not use a fallback when the primary succeeds', async () => {
    const groq = llmRegistry.get('groq');
    const spy = vi.spyOn(groq, 'generate').mockResolvedValue('# Ok');
    try {
      const res = await generateNotes(transcript, baseConfig);
      expect(res.provider).toBe('groq');
      expect(res.fallback).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('fails when the primary is unconfigured and there is no fallback', async () => {
    await expect(
      generateNotes(transcript, { ...baseConfig, groqApiKey: '', llmFallback: {} })
    ).rejects.toThrow(/API key/);
  });
});

describe('config migration', () => {
  const deprecated = { 'gemini-3.5-flash': 'gemini-3.8-flash' };

  it('moves the legacy Gemini model and fallback into the new keys', () => {
    const { set, remove } = migrateLegacyModels(
      { selectedModel: 'gemini-3.5-flash', secondaryGeminiModel: 'gemini-3.7-flash' }, deprecated
    );
    expect(set.llmModels).toEqual({ gemini: 'gemini-3.8-flash' });
    expect(set.llmFallback).toEqual({ provider: 'gemini', model: 'gemini-3.7-flash' });
    expect(remove).toEqual(expect.arrayContaining(['selectedModel', 'geminiModel', 'secondaryGeminiModel']));
  });

  it('is a no-op once migrated and keeps existing choices', () => {
    expect(migrateLegacyModels({ llmModels: { gemini: 'gemini-3.8-flash' } }, deprecated)).toEqual({ set: {}, remove: [] });
    const { set } = migrateLegacyModels(
      { selectedModel: 'x', llmModels: { gemini: 'kept' }, secondaryGeminiModel: 'y', llmFallback: { provider: 'groq' } }, deprecated
    );
    expect(set.llmModels).toBeUndefined();
    expect(set.llmFallback).toBeUndefined();
  });

  it('remaps retired Gemini IDs saved under the new key', () => {
    const { set } = migrateLegacyModels({ llmModels: { gemini: 'gemini-3.5-flash' } }, deprecated);
    expect(set.llmModels?.gemini).toBe('gemini-3.8-flash');
  });

  it('migrates retired models across all providers while preserving working older models', () => {
    const maps = deprecatedModelMaps();
    const firstRun = migrateProviderModels(
      {
        llmModels: {
          claude: 'claude-sonnet-4-5',
          gemini: 'gemini-3.8-flash', // working older model -> kept
          groq: 'llama-3.3-70b-versatile', // one-time free-tier shutdown migration
        },
        sttModels: {
          assemblyai: 'universal-3-pro',
          sarvam: 'saaras:v3', // working older model -> kept
        },
        llmFallback: { provider: 'claude', model: 'claude-sonnet-4-5' },
        modelMigrationVersion: 0,
      },
      maps,
    );
    expect(firstRun.set.llmModels).toEqual({
      claude: 'claude-sonnet-5-5',
      gemini: 'gemini-3.8-flash',
      groq: 'openai/gpt-oss-120b',
    });
    expect(firstRun.set.sttModels).toEqual({
      assemblyai: 'assemblyai-stt-3-7',
      sarvam: 'saaras:v3',
    });
    expect(firstRun.set.llmFallback).toEqual({ provider: 'claude', model: 'claude-sonnet-5-5' });
    expect(firstRun.set.modelMigrationVersion).toBe(2);

    // Kimi K2.6, as the main model or the fallback, also for people already on the newest version.
    expect(migrateProviderModels(
      { llmModels: { kimi: 'kimi-k2.6' }, llmFallback: { provider: 'kimi', model: 'kimi-k2.6' }, modelMigrationVersion: 2 },
      maps,
    ).set).toEqual({ llmModels: { kimi: 'kimi-k3.2-flash' }, llmFallback: { provider: 'kimi', model: 'kimi-k3.2-flash' } });

    // v1 -> v2 migrates saved Latest-tab aliases once while preserving later Custom choices.
    const fromV1 = migrateProviderModels(
      {
        llmModels: { gemini: 'gemini-flash-latest' },
        llmFallback: { provider: 'gemini', model: 'gemini-pro-latest' },
        modelMigrationVersion: 1,
      },
      maps,
    );
    expect(fromV1.set.llmModels).toEqual({ gemini: 'gemini-4-hydrogen' });
    expect(fromV1.set.llmFallback).toEqual({ provider: 'gemini', model: 'gemini-4-carbon' });
    expect(fromV1.set.modelMigrationVersion).toBe(2);

    // Once at v2, Enterprise Llama 3.3 or custom -latest selections are kept.
    const secondRun = migrateProviderModels(
      {
        llmModels: { groq: 'llama-3.3-70b-versatile', gemini: 'gemini-flash-latest' },
        modelMigrationVersion: 2,
      },
      maps,
    );
    expect(secondRun.set).toEqual({});
  });
});
