// Helpers over the provider descriptors served by `providers:list` (see electron/providers).

import type { ModelSuggestion, ProviderDescriptor, ProviderDescriptors, ProviderKind } from '@shared';

type Providers = ProviderDescriptors | null | undefined;

/** Config values (or unsaved form values) that name the chosen engines. */
export interface ProviderSelection {
  sttService?: string;
  llmProvider?: string;
}

/** A config or form object read by key (credentials differ per provider). */
type Values = object | null | undefined;

function valueOf(values: Values, key: string): unknown {
  return values ? (values as Record<string, unknown>)[key] : undefined;
}

export function findProvider(
  providers: Providers,
  kind: ProviderKind,
  id: string | null | undefined,
): ProviderDescriptor | null {
  return providers?.[kind]?.find((p) => p.id === id) || null;
}

/** The provider chosen in config for a kind ('stt' uses sttService, 'llm' uses llmProvider). */
export function selectedProvider(
  providers: Providers,
  kind: ProviderKind,
  cfg: ProviderSelection | null | undefined,
): ProviderDescriptor | null {
  const id = kind === 'stt' ? cfg?.sttService : cfg?.llmProvider;
  return findProvider(providers, kind, id) || providers?.[kind]?.[0] || null;
}

/** True when every required credential of the provider has a value in `values` (or a default, e.g. a local server URL). */
export function isProviderConfigured(provider: ProviderDescriptor | null | undefined, values: Values): boolean {
  if (!provider) return false;
  return provider.credentials
    .filter((f) => f.required)
    .every((f) => String(valueOf(values, f.configKey) || f.defaultValue || '').trim());
}

/** Every config key stored by providers (credentials + options), across both kinds. */
export function providerConfigKeys(providers: Providers): string[] {
  const keys = new Set<string>();
  const kinds: ProviderKind[] = ['stt', 'llm'];
  for (const kind of kinds) {
    for (const p of providers?.[kind] || []) {
      for (const f of [...p.credentials, ...(p.options || [])]) keys.add(f.configKey);
    }
  }
  return [...keys];
}

/** Which engines are chosen and whether their credentials are filled in. */
export interface SetupState {
  /** False until the providers and the config have loaded. */
  ready: boolean;
  sttDone: boolean;
  llmDone: boolean;
  stt: ProviderDescriptor | null;
  llm: ProviderDescriptor | null;
}

/** Setup progress for the Dashboard card / Settings redirect. Unknown until providers load. */
export function getSetupState(providers: Providers, cfg: ProviderSelection | null | undefined): SetupState {
  if (!providers || !cfg) return { ready: false, sttDone: true, llmDone: true, stt: null, llm: null };
  const stt = selectedProvider(providers, 'stt', cfg);
  const llm = selectedProvider(providers, 'llm', cfg);
  return {
    ready: true,
    stt,
    llm,
    sttDone: isProviderConfigured(stt, cfg),
    llmDone: isProviderConfigured(llm, cfg),
  };
}

/** Display name for a provider id, falling back to the raw id (e.g. for old sessions). */
export function providerName(providers: Providers, kind: ProviderKind, id: string): string {
  return findProvider(providers, kind, id)?.name || id;
}

/** Settings headings for the provider `group` ids, in display order. */
export const PROVIDER_GROUPS: Record<ProviderKind, Array<{ id: string; label: string }>> = {
  stt: [
    { id: 'cloud', label: 'Cloud platforms' },
    { id: 'specialist', label: 'Speech specialists' },
    { id: 'indic-fast', label: 'Indic languages & fast Whisper' },
  ],
  llm: [
    { id: 'frontier', label: 'Frontier labs' },
    { id: 'open-weight', label: 'Open-weight labs' },
    { id: 'aggregator', label: 'Fast inference & model hubs' },
    { id: 'local', label: 'Local & custom' },
  ],
};

export interface ProviderGroup {
  id: string;
  label: string;
  providers: ProviderDescriptor[];
}

/**
 * Providers split under their Settings headings, in heading order and registry order within
 * each. Providers with no or an unknown `group` go into a trailing "Other" group.
 */
export function groupProviders(providers: ProviderDescriptor[], kind: ProviderKind): ProviderGroup[] {
  const groups: ProviderGroup[] = PROVIDER_GROUPS[kind].map((g) => ({ ...g, providers: [] }));
  const other: ProviderGroup = { id: 'other', label: 'Other', providers: [] };
  for (const p of providers) {
    (groups.find((g) => g.id === p.group) || other).providers.push(p);
  }
  return [...groups, other].filter((g) => g.providers.length > 0);
}

/** True when the provider takes an API key (local servers such as Ollama don't). */
export function needsApiKey(provider: ProviderDescriptor | null | undefined): boolean {
  return !!provider?.credentials.some((f) => f.type === 'password' && f.required);
}

/** A "Suggested" pick in Settings: one provider + model chosen together with one click. */
export interface SuggestedPick extends ModelSuggestion {
  /** `<provider id>:<model id>`. */
  id: string;
  provider: ProviderDescriptor;
  model: string;
}

/** The models providers mark `suggested`, in their `order` (registry order breaks ties). */
export function suggestedPicks(providers: ProviderDescriptor[] | null | undefined): SuggestedPick[] {
  const picks: SuggestedPick[] = [];
  for (const provider of providers || []) {
    for (const m of [...provider.models, ...(provider.olderModels || [])]) {
      if (m.suggested) picks.push({ ...m.suggested, id: `${provider.id}:${m.id}`, provider, model: m.id });
    }
  }
  return picks.sort((a, b) => a.order - b.order);
}

/** True when the pick's provider is the chosen one and its model is the one chosen for that provider. */
export function isPickActive(pick: SuggestedPick, providerId: string | null | undefined, models: Record<string, string> | null | undefined): boolean {
  return pick.provider.id === providerId && (models?.[pick.provider.id] || pick.provider.defaultModel) === pick.model;
}
