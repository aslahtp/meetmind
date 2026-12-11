# Adding a speech-to-text or LLM provider

Every engine is one self-describing module. The Settings screens, key checks, connection tests and config keys are all generated from the module, so apart from typing any new config key (step 3) nothing else needs to change.

## Steps

1. **Create the module** in `electron/providers/stt/<name>.ts` (transcription) or `electron/providers/llm/<name>.ts` (note generation). A provider is a plain object typed `STTProvider` or `LLMProvider` (`electron/shared/providers.ts`) and `export default`ed, so tests can `vi.spyOn` its functions.
   - An LLM with an OpenAI-compatible `chat/completions` API is a few lines on `createOpenAICompatibleLLM()` (`providers/shared/openai-compat-llm.ts`); copy `llm/deepseek.ts` (fixed URL), `llm/kimi.ts` (region select) or `llm/custom.ts` (user-entered URL and model). Other APIs: copy `llm/claude.ts` or `llm/ollama.ts`.
   - An STT with a synchronous upload API: copy `stt/deepgram.ts` (raw body) or `stt/elevenlabs.ts` (multipart, word-level results). With a size or length limit per request: `stt/openai.ts` on `transcribeInChunks()`. A job API that you poll: `stt/speechmatics.ts` or `stt/gladia.ts` on `pollUntil()`.
2. **Register it**: import it and add it to the list in `electron/providers/index.ts`. The first provider of each kind is the default for new installs, unless the registry names another (`createRegistry(kind, fns, { defaultId })`; transcription starts on `DEFAULT_STT`, AssemblyAI, and notes on `DEFAULT_LLM`, OpenRouter Free).
3. **Type its config keys**: add every new `configKey` to `ProviderConfigFields` in `electron/shared/config.ts`.
4. **Add an icon** (optional) in `renderer/components/settings/providers/providerIcons.ts`, keyed by the descriptor's `icon` id: a lucide icon, or a brand SVG in `assets/icons/services/` wired through `renderer/components/ProviderLogos.tsx`. Without one, a generic icon is shown.
5. **Add a test** in `tests/newProviders.test.ts` (or `tests/providers.test.ts`) that mocks `fetch` (the contract tests already cover descriptor shape).
6. **Bump the version and changelog** per `AGENTS.md`, and list the provider in the docs it names.

## Descriptor

Shared fields (both kinds):

| Field | Purpose |
| --- | --- |
| `id`, `name`, `badge`, `icon`, `pricing`, `description` | Card text in Settings |
| `group` | Heading the card is listed under in Settings (`PROVIDER_GROUPS` in `renderer/lib/providers.ts`: STT `cloud`, `specialist`, `indic-fast`; LLM `frontier`, `open-weight`, `aggregator`, `local`) |
| `credentials[]` | `{ configKey, label, type: 'password' \| 'text' \| 'select', placeholder, hint, link, required, defaultValue?, choices? }`. Every `configKey` is stored in the config automatically. A key shared by two providers (for example `groqApiKey`) is declared in both. Connection fields (project ID, service account key path) sit here; per-model options belong in `options[]` |
| `options[]` | Optional model or transcription options (same field shape as `credentials[]`, rendered in the Model card below the picker) |
| `guide[]` | "How to get a key" steps: `{ text, url?, hint? }` |
| `models[]`, `defaultModel` | Current curated `{ id, name, badge, description }` list and the default ID |
| `models[].suggested` | Optional `{ order, name, badge, description, pricing }`: offers this provider + model as a one-click card in the "Suggested" row above the provider grid (today AssemblyAI and Groq Whisper for transcription, OpenRouter Free and the Gemini free tier for notes) |
| `olderModels[]` | Optional previous-generation models still supported by the provider, tucked under a collapsible "Show older models" section in Settings (and an "Older" group in Fallback) |
| `allowCustomModel` | Show a free-text model ID field. For an LLM it sits behind a Pinned / Custom toggle |
| `customModelOnly` | No curated list (`models: []`, `defaultModel: ''`): Settings shows only the model ID field, for servers whose models the user chooses (LM Studio, custom endpoints) |
| `canListModels` + `listModels({ config })` | Set both to add a "Load available models" button that fills the model ID field's suggestions from the server (`providers:list-models` IPC) |
| `capabilities` | Optional, for example `{ diarization: false }` shows a hint in the UI |
| `test({ config, model })` | Throws if the credentials or model do not work |

Keys starting with `_` (for example `_deprecatedModels`, which remaps permanently retired IDs on config load for any STT or LLM provider) and functions stay in the main process and are never sent to the renderer.

STT only: `transcribe({ wavPath, model, config, onProgress })` returns `[{ speaker, text, startTime, endTime }]`. The silence check and progress scaling are handled by `services/transcription.ts`. For services with an upload limit, use `transcribeInChunks()` (`providers/shared/chunked-stt.ts`, built on `providers/shared/wav.ts`), which splits the WAV, retries rate limits and merges the overlaps. Name speakers "Speaker 1", "Speaker 2", … in order of first appearance (`createSpeakerNamer()` in `providers/shared/words-to-segments.ts`), and throw "No speech detected" on an empty result.

LLM only: `generate({ systemPrompt, userPrompt, model, config, json, onText })` returns the raw model text. Fence stripping, JSON parsing, normalization and the fallback to another provider are handled by `services/notes.ts`. `json` is true in structured-notes mode. Stream the answer if the API can and call `onText(delta)` with each piece of text as it arrives; the meeting page uses it for a live preview. `onText` may be undefined, and a provider that can't stream just ignores it and still returns the full text.

## Rules

- Provider modules must not import `electron` or `electron-store` at load time (require heavy SDKs lazily inside functions) so they can be unit-tested. Use `providers/shared/log.ts` instead of `utils/logger`.
- Use `providers/shared/http.ts` (`fetchJson`, or `httpError` for a streamed response's non-2xx status) so errors carry `.status` and `.retryAfterMs`. Read a server-sent-events stream with `readEvents` from `providers/shared/sse.ts`.
- An LLM must throw, not return, when its output is incomplete (cut off at the token limit, refused), so `services/notes.ts` can try the fallback. `createOpenAICompatibleLLM()` already does, and strips `<think>` reasoning blocks from the notes.
- Never log API keys.
