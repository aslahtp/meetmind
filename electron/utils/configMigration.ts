import type { LlmFallback } from '../shared';

/** The saved settings the migration reads. */
interface LegacyModelSettings {
  selectedModel?: string;
  geminiModel?: string;
  secondaryGeminiModel?: string;
  llmModels?: Record<string, string>;
  llmFallback?: LlmFallback;
}

/**
 * Pure config migration (no electron-store) so it can be unit tested.
 *
 * Pre-4.0 configs stored a single Gemini model (`selectedModel` / `geminiModel`)
 * and an optional same-provider fallback (`secondaryGeminiModel`). 4.0 keeps a
 * model per provider (`llmModels`) and a cross-provider fallback (`llmFallback`).
 *
 * Returns { set, remove } describing what to write/delete; both are empty when
 * there is nothing to migrate, so calling it on every read is cheap and idempotent.
 */
function migrateLegacyModels(raw: LegacyModelSettings, deprecatedGeminiModels: Record<string, string> = {}) {
  const set: { llmModels?: Record<string, string>; llmFallback?: LlmFallback } = {};
  const remove: string[] = [];

  const remap = (id: string) => deprecatedGeminiModels[id] || id;
  const legacyModel = raw.selectedModel || raw.geminiModel || '';
  const llmModels: Record<string, string> = raw.llmModels && typeof raw.llmModels === 'object' ? raw.llmModels : {};

  if (legacyModel) {
    if (!llmModels.gemini) set.llmModels = { ...llmModels, gemini: remap(legacyModel) };
    remove.push('selectedModel', 'geminiModel');
  }

  // Retired Gemini IDs saved under the new key.
  const current = (set.llmModels || llmModels).gemini;
  if (current && deprecatedGeminiModels[current]) {
    set.llmModels = { ...(set.llmModels || llmModels), gemini: deprecatedGeminiModels[current] };
  }

  const legacyFallback = raw.secondaryGeminiModel || '';
  if (legacyFallback) {
    const existing = raw.llmFallback && raw.llmFallback.provider;
    if (!existing) set.llmFallback = { provider: 'gemini', model: remap(legacyFallback) };
    remove.push('secondaryGeminiModel');
  }

  return { set, remove };
}

const CURRENT_MODEL_MIGRATION_VERSION = 1;

/**
 * One-time remappings for models that were retired for Free/Developer tiers
 * (e.g. Groq Llama 3.x on Aug 16, 2026) while still kept selectable for Enterprise users.
 */
const ONE_TIME_LLM_MIGRATIONS: Record<string, Record<string, string>> = {
  groq: {
    'llama-3.3-70b-versatile': 'openai/gpt-oss-120b',
    'llama-3.1-8b-instant': 'openai/gpt-oss-20b',
  },
};

interface ProviderModelSettings {
  llmModels?: Record<string, string>;
  sttModels?: Record<string, string>;
  llmFallback?: LlmFallback;
  modelMigrationVersion?: number;
}

interface DeprecatedModelMaps {
  llm?: Record<string, Record<string, string>>;
  stt?: Record<string, Record<string, string>>;
}

function remapSavedMap(
  saved: Record<string, string> | undefined,
  maps: Record<string, Record<string, string>>,
): Record<string, string> | undefined {
  if (!saved || typeof saved !== 'object') return undefined;
  let next: Record<string, string> | undefined;
  for (const [providerId, deprecated] of Object.entries(maps)) {
    const current = saved[providerId];
    if (current && deprecated[current]) {
      next = next || { ...saved };
      next[providerId] = deprecated[current];
    }
  }
  return next;
}

/**
 * Remaps permanently retired models across every STT and LLM provider on every read,
 * and applies versioned one-time migrations (such as Groq free-tier shutdowns) once.
 */
function migrateProviderModels(
  raw: ProviderModelSettings,
  deprecatedMaps: DeprecatedModelMaps = {},
) {
  const set: {
    llmModels?: Record<string, string>;
    sttModels?: Record<string, string>;
    llmFallback?: LlmFallback;
    modelMigrationVersion?: number;
  } = {};

  const llmSaved = raw.llmModels && typeof raw.llmModels === 'object' ? raw.llmModels : {};
  const sttSaved = raw.sttModels && typeof raw.sttModels === 'object' ? raw.sttModels : {};
  let nextLlm = remapSavedMap(llmSaved, deprecatedMaps.llm || {});
  const nextStt = remapSavedMap(sttSaved, deprecatedMaps.stt || {});

  let nextFallback: LlmFallback | undefined;
  const fb = raw.llmFallback;
  if (fb?.provider && fb.model) {
    const fbDeprecated = deprecatedMaps.llm?.[fb.provider];
    if (fbDeprecated?.[fb.model]) {
      nextFallback = { provider: fb.provider, model: fbDeprecated[fb.model] };
    }
  }

  const version = typeof raw.modelMigrationVersion === 'number' ? raw.modelMigrationVersion : 0;
  if (version < CURRENT_MODEL_MIGRATION_VERSION) {
    const oneTimeLlm = remapSavedMap(nextLlm || llmSaved, ONE_TIME_LLM_MIGRATIONS);
    if (oneTimeLlm) nextLlm = oneTimeLlm;

    const fbNow = nextFallback || fb;
    if (fbNow?.provider && fbNow.model) {
      const fbOneTime = ONE_TIME_LLM_MIGRATIONS[fbNow.provider];
      if (fbOneTime?.[fbNow.model]) {
        nextFallback = { provider: fbNow.provider, model: fbOneTime[fbNow.model] };
      }
    }
    set.modelMigrationVersion = CURRENT_MODEL_MIGRATION_VERSION;
  }

  if (nextLlm) set.llmModels = nextLlm;
  if (nextStt) set.sttModels = nextStt;
  if (nextFallback) set.llmFallback = nextFallback;

  return { set };
}

export { CURRENT_MODEL_MIGRATION_VERSION, migrateLegacyModels, migrateProviderModels };
