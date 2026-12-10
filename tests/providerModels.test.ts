// Every model of every provider, end to end against a fake server: each model a provider lists
// (current and older, plus a typed ID for providers without a list) must produce notes or a
// transcript and pass the connection test, and the request must carry that model.
import { describe, it, expect, vi, beforeAll, afterAll, type Mock } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { llmRegistry, sttRegistry } from '../electron/providers/index';
import type { Config, LLMProvider, CredentialField, STTProvider } from '../electron/shared';

type FetchMock = Mock<typeof fetch>;

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'x',
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
    json: async () => body,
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

/** All models a provider offers in Settings, or a typed ID when it has no list. */
function allModels(p: LLMProvider | STTProvider): string[] {
  const ids = [...p.models, ...(p.olderModels || [])].map((m) => m.id);
  return ids.length ? ids : ['my-served-model'];
}

/** A config that fills every required credential with a plausible value. */
function configFor(p: LLMProvider | STTProvider): Partial<Config> {
  const values: Record<string, string> = {};
  const fill = (f: CredentialField) => {
    if (f.defaultValue) values[f.configKey] = f.defaultValue;
    else if (f.choices?.length) values[f.configKey] = f.choices[0].value;
    else if (f.type === 'password') values[f.configKey] = 'test-key';
    else if (/url/i.test(f.configKey)) values[f.configKey] = 'http://localhost:8000/v1';
    else if (/region/i.test(f.configKey)) values[f.configKey] = 'eastus';
    else values[f.configKey] = 'test-value';
  };
  p.credentials.forEach(fill);
  // Older Google STT models (latest_long) use the v1 API with the plain key.
  if (p.id === 'google') values.googleCloudProjectId = '';
  return values as unknown as Partial<Config>;
}

const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;

// ── Note generation ─────────────────────────────────────────────────────────────────────

const NOTES = { markdown: '# Notes\n\nAll good.', json: '{"title":"Notes"}' };

/** A fake for every LLM API shape MeetMind speaks: OpenAI-compatible, Anthropic and Ollama. */
function llmServer(model: string, answer: string): FetchMock {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const body = init?.body ? bodyOf(init) : {};
    if (url.endsWith('/messages')) {
      if (!body.stream) return jsonResponse(200, { content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' });
      const events = [
        { type: 'message_start', message: { content: [] } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        { type: 'message_stop' },
      ];
      return streamResponse(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
    }
    if (url.endsWith('/api/chat')) {
      return streamResponse([
        JSON.stringify({ message: { content: answer }, done: false }),
        JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop' }),
      ].join('\n') + '\n');
    }
    if (url.endsWith('/api/tags')) return jsonResponse(200, { models: [{ name: model }] });
    if (url.endsWith('/models')) return jsonResponse(200, { data: [{ id: model }] });
    if (url.endsWith('/chat/completions')) {
      if (!body.stream) return jsonResponse(200, { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
      return streamResponse(
        `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`
        + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
      );
    }
    throw new Error(`Unexpected request ${init?.method || 'GET'} ${url}`);
  });
}

/** Stand-in for the @google/genai SDK that records the model of each call. */
function geminiSdk(answer: string, seen: string[]) {
  return {
    GoogleGenAI: class {
      models = {
        async generateContentStream({ model }: { model: string }) {
          seen.push(model);
          return (async function* () { yield { text: answer }; })();
        },
        async generateContent({ model }: { model: string }) {
          seen.push(model);
          return { text: 'OK' };
        },
      };
    },
  };
}

/** The model a fake request was for, whichever API the provider called. */
function requestedModels(fetchImpl: FetchMock): string[] {
  return fetchImpl.mock.calls
    .filter(([input]) => /\/(messages|chat|chat\/completions)$/.test(String(input)))
    .map(([, init]) => String(bodyOf(init).model));
}

describe('every note-generation model', () => {
  for (const provider of llmRegistry.list()) {
    describe(provider.name, () => {
      for (const model of allModels(provider)) {
        for (const mode of ['markdown', 'json'] as const) {
          it(`${model} writes ${mode} notes`, async () => {
            const answer = NOTES[mode];
            const fetchImpl = llmServer(model, answer);
            const seen: string[] = [];
            const streamed: string[] = [];
            const text = await provider.generate({
              systemPrompt: 'Write meeting notes.',
              userPrompt: 'Speaker 1: Hello.',
              model,
              config: configFor(provider),
              json: mode === 'json',
              onText: (delta) => streamed.push(delta),
            }, { fetchImpl, sdk: geminiSdk(answer, seen) });
            expect(text.trim()).toBe(answer);
            expect(streamed.join('').trim()).toBe(answer);
            expect(provider.id === 'gemini' ? seen : requestedModels(fetchImpl)).toEqual([model]);
          });
        }

        it(`${model} passes the connection test`, async () => {
          const fetchImpl = llmServer(model, 'OK');
          const seen: string[] = [];
          await provider.test({ config: configFor(provider), model }, { fetchImpl, sdk: geminiSdk('OK', seen) });
          const asked = provider.id === 'gemini' ? seen : requestedModels(fetchImpl);
          // Providers whose test only reads the server's model list send no completion.
          for (const m of asked) expect(m).toBe(model);
          expect(seen.length + fetchImpl.mock.calls.length).toBeGreaterThan(0);
        });
      }

      it('maps every retired model to one it still offers', () => {
        const offered = new Set(allModels(provider));
        for (const [from, to] of Object.entries(provider._deprecatedModels || {})) {
          expect(offered.has(to), `${from} -> ${to}`).toBe(true);
        }
      });
    });
  }
});

// ── Speech-to-text ──────────────────────────────────────────────────────────────────────

let wavPath = '';
beforeAll(() => {
  wavPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'meetmind-models-')), 'a.wav');
  fs.writeFileSync(wavPath, Buffer.from('RIFF....WAVEfake'));
});
afterAll(() => fs.rmSync(path.dirname(wavPath), { recursive: true, force: true }));

const sttDeps = { sleepImpl: async () => {}, durationSeconds: 60, extractChunk: () => new Uint8Array(8) };

/** A fake for each speech-to-text API, routed by URL, that records the model each request names. */
function sttServer(models: string[]): FetchMock {
  const note = (m: unknown) => { if (m) models.push(String(m)); };
  const form = (init?: RequestInit) => (init?.body instanceof FormData ? init.body : null);
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || 'GET';
    const host = url.host;

    if (host.includes('deepgram.com')) {
      if (url.pathname.endsWith('/projects')) return jsonResponse(200, { projects: [] });
      note(url.searchParams.get('model'));
      return jsonResponse(200, { results: { utterances: [{ start: 0, end: 1, transcript: 'Hello.', speaker: 0 }] } });
    }
    if (url.pathname.endsWith('/audio/transcriptions')) {
      note(form(init)?.get('model'));
      return jsonResponse(200, { text: 'Hello.', segments: [{ start: 0, end: 1, text: 'Hello.', speaker: 'A', speaker_id: 'speaker_0' }] });
    }
    if (url.pathname.endsWith('/models') || url.pathname.endsWith('/v1/models')) return jsonResponse(200, { data: [], models: [] });
    if (host.includes('elevenlabs.io')) {
      note(form(init)?.get('model_id'));
      return jsonResponse(200, { words: [{ text: 'Hello.', start: 0, end: 1, type: 'word', speaker_id: 'speaker_0' }] });
    }
    if (host.includes('speechmatics.com')) {
      if (method === 'POST') {
        const config = JSON.parse(String(form(init)?.get('config'))) as { transcription_config: { model: string } };
        note(config.transcription_config.model);
        return jsonResponse(201, { id: 'job1' });
      }
      if (url.pathname.endsWith('/transcript')) {
        return jsonResponse(200, { results: [{ type: 'word', start_time: 0, end_time: 1, alternatives: [{ content: 'Hello', speaker: 'S1' }] }] });
      }
      if (url.pathname.endsWith('/jobs')) return jsonResponse(200, { jobs: [] });
      return jsonResponse(200, { job: { status: 'done' } });
    }
    if (host.includes('gladia.io')) {
      if (url.pathname.endsWith('/upload')) return jsonResponse(200, { audio_url: 'https://gladia/a' });
      if (method === 'POST') { note(bodyOf(init).model); return jsonResponse(201, { id: 'g1' }); }
      return jsonResponse(200, { status: 'done', items: [], result: { transcription: { utterances: [{ start: 0, end: 1, text: 'Hello.', speaker: 0 }] } } });
    }
    if (host.includes('rev.ai')) {
      if (url.pathname.endsWith('/account')) return jsonResponse(200, { email: 'x' });
      if (method === 'POST') { note('machine'); return jsonResponse(200, { id: 'r1', status: 'in_progress' }); }
      if (url.pathname.endsWith('/transcript')) {
        return jsonResponse(200, { monologues: [{ speaker: 0, elements: [{ type: 'text', value: 'Hello', ts: 0, end_ts: 1 }] }] });
      }
      return jsonResponse(200, { status: 'transcribed' });
    }
    if (host.endsWith('api.cognitive.microsoft.com')) {
      if (url.pathname.endsWith('/issueToken')) return jsonResponse(200, 'token');
      const definition = JSON.parse(String(form(init)?.get('definition'))) as { enhancedMode?: { model?: string } };
      note(definition.enhancedMode ? 'mai-transcribe-2' : 'fast');
      return jsonResponse(200, { phrases: [{ speaker: 1, offsetMilliseconds: 0, durationMilliseconds: 1000, text: 'Hello.' }] });
    }
    throw new Error(`Unexpected request ${method} ${url}`);
  });
}

/** Engines that run through an SDK or a multi-step Google/Sarvam flow are covered through their request options. */
const OPTION_ONLY = new Set(['google', 'assemblyai', 'sarvam']);

describe('every speech-to-text model', () => {
  for (const provider of sttRegistry.list()) {
    describe(provider.name, () => {
      for (const model of allModels(provider)) {
        if (OPTION_ONLY.has(provider.id)) {
          it(`${model} is sent as the request's model`, () => {
            const options = provider._requestOptions!({ wavPath, model, language: 'auto' });
            const sent = options.model ?? (options.speech_models as string[] | undefined)?.[0];
            expect(sent).toBe(model);
          });
          continue;
        }

        it(`${model} transcribes with speaker-labelled segments`, async () => {
          const models: string[] = [];
          const fetchImpl = sttServer(models);
          const segments = await provider.transcribe({ wavPath, model, config: configFor(provider) }, { fetchImpl, ...sttDeps });
          expect(segments.length).toBeGreaterThan(0);
          expect(segments[0].text).toMatch(/Hello/);
          expect(segments[0].speaker).toMatch(/^Speaker /);
          expect(new Set(models)).toEqual(new Set([model]));
        });

        it(`${model} passes the connection test`, async () => {
          const fetchImpl = sttServer([]);
          await provider.test({ config: configFor(provider), model }, { fetchImpl, ...sttDeps });
        });
      }

      it('maps every retired model to one it still offers', () => {
        const offered = new Set(allModels(provider));
        for (const [from, to] of Object.entries(provider._deprecatedModels || {})) {
          expect(offered.has(to), `${from} -> ${to}`).toBe(true);
        }
      });
    });
  }
});
