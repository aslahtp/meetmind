// STT / LLM provider types. Sources: electron/providers/{registry,index}.ts and the provider modules
// (stt/*.ts, llm/*.ts). `ProviderDescriptor` is what `describe()` sends to the renderer (functions and
// `_`-prefixed keys stripped); `STTProvider` / `LLMProvider` add the runtime functions (used from Phase 5).

import type { Config } from './config';
import type { TranscriptSegment } from './session';

export type ProviderKind = 'stt' | 'llm';

export interface ProviderLink {
  href: string;
  label: string;
}

export interface ProviderOptionChoice {
  value: string;
  label: string;
}

/** One credential or option stored in config under `configKey`. */
export interface CredentialField {
  configKey: string;
  label: string;
  type: 'password' | 'text' | 'select';
  placeholder?: string;
  hint?: string;
  link?: ProviderLink;
  required?: boolean;
  defaultValue?: string;
  choices?: ProviderOptionChoice[];
  [key: string]: unknown;
}

export interface ModelOption {
  id: string;
  name: string;
  badge?: string;
  description?: string;
  /** Offer this provider + model as a one-click pick in Settings' "Suggested" row. */
  suggested?: ModelSuggestion;
}

/** A "Suggested" card in Settings: picking it selects the provider and this model together. */
export interface ModelSuggestion {
  /** Position in the Suggested row (lowest first). */
  order: number;
  /** Card title, e.g. "OpenRouter Free". */
  name: string;
  badge?: string;
  description: string;
  pricing?: string;
}

export interface GuideStep {
  text: string;
  url?: string;
}

export interface ProviderCapabilities {
  diarization: boolean;
  languages: string[];
}

/** Serializable provider metadata (what `providers:list` returns for each engine). */
export interface ProviderDescriptor {
  id: string;
  name: string;
  badge?: string;
  /** Icon key, see renderer/components/settings/providers/providerIcons.ts. */
  icon?: string;
  pricing?: string;
  description?: string;
  credentials: CredentialField[];
  /** Non-credential model/transcription options shown in the Model card. */
  options?: CredentialField[];
  guide?: GuideStep[];
  models: ModelOption[];
  /** Previous-generation models still supported by the provider, tucked behind a collapsible toggle. */
  olderModels?: ModelOption[];
  defaultModel: string;
  allowCustomModel?: boolean;
  /** STT only. */
  capabilities?: ProviderCapabilities;
  /** Heading the provider is listed under in Settings (see renderer/lib/providers.ts `PROVIDER_GROUPS`). */
  group?: string;
  /** No curated models: the user always types a model ID (`models` is empty, `defaultModel` is ''). */
  customModelOnly?: boolean;
  /** The provider implements `listModels()`, so Settings can offer the server's own model list. */
  canListModels?: boolean;
  [key: string]: unknown;
}

/** One model reported by a provider's own model list (`providers:list-models`). */
export interface ListedModel {
  id: string;
  name?: string;
  description?: string;
}

/** `providers:list-models` input. `values` are the (possibly unsaved) form values. */
export interface ProviderListModelsInput {
  kind: ProviderKind;
  id: string;
  values?: Record<string, string>;
}

export interface ListModelsArgs {
  config: Partial<Config>;
}

/** `providers:list` */
export interface ProviderDescriptors {
  stt: ProviderDescriptor[];
  llm: ProviderDescriptor[];
}

/** `providers:test` input. `values` are the (possibly unsaved) form values. */
export interface ProviderTestInput {
  kind: ProviderKind;
  id: string;
  values?: Record<string, string>;
  model?: string;
}

/** Test hook shared by both kinds: throws when the credentials don't work. */
export interface ProviderTestArgs {
  config: Partial<Config>;
  model: string;
}

/** Test doubles for the network/SDK, passed as the second argument by unit tests. */
export interface ProviderDeps {
  fetchImpl?: typeof fetch;
  /** Replaces the provider's SDK module; each provider casts it to the shape it uses. */
  sdk?: unknown;
  /** Replaces the real sleep between retries and polls. */
  sleepImpl?: (ms: number) => Promise<void>;
  /** Skips reading the WAV header (chunked STT providers). */
  durationSeconds?: number;
  /** Replaces cutting a chunk out of the WAV (chunked STT providers). */
  extractChunk?: (wavPath: string, startSec: number, endSec: number) => Uint8Array<ArrayBuffer>;
}

export interface STTTranscribeArgs {
  wavPath: string;
  model: string;
  config: Partial<Config>;
  /** Progress 0-100 within the transcription stage. */
  onProgress?: (percent: number) => void;
}

export interface STTProvider extends ProviderDescriptor {
  /** Pure helpers exposed for unit tests; not sent to the renderer. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each provider exposes differently-typed helpers; tests call them directly
  _internals?: Record<string, (...args: any[]) => any>;
  _requestOptions?: (args: { wavPath: string; model: string; prompt?: unknown; keyterms?: unknown; language?: unknown }) => Record<string, unknown>;
  /** Retired model IDs mapped to their replacements (not sent to the renderer). */
  _deprecatedModels?: Record<string, string>;
  transcribe: (args: STTTranscribeArgs, deps?: ProviderDeps) => Promise<TranscriptSegment[]>;
  test: (args: ProviderTestArgs, deps?: ProviderDeps) => Promise<void>;
  listModels?: (args: ListModelsArgs, deps?: ProviderDeps) => Promise<ListedModel[]>;
}

export interface LLMGenerateArgs {
  systemPrompt: string;
  userPrompt: string;
  model: string;
  config: Partial<Config>;
  /** Ask for JSON output (false in Markdown mode). */
  json?: boolean;
  /** Called with each streamed piece of text. */
  onText?: (delta: string) => void;
}

export interface LLMProvider extends ProviderDescriptor {
  generate: (args: LLMGenerateArgs, deps?: ProviderDeps) => Promise<string>;
  test: (args: ProviderTestArgs, deps?: ProviderDeps) => Promise<void>;
  /** The server's own model list; set `canListModels: true` alongside it. */
  listModels?: (args: ListModelsArgs, deps?: ProviderDeps) => Promise<ListedModel[]>;
  /** Retired model IDs mapped to their replacements (not sent to the renderer). */
  _deprecatedModels?: Record<string, string>;
}
