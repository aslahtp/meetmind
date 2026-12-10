import React, { useEffect, useState } from 'react';
import { ChevronRight, ListRestart, Loader2 } from 'lucide-react';
import { TextField, SegmentedControl } from '../../ui/index';
import { RadioCardGroup } from '../SettingsParts';
import type { ListedModel, ModelOption, Outcome, ProviderDescriptor, ProviderModelsResult } from '@shared';
import { errorMessage } from '../../../lib/errors';

/** Which of the model pickers is showing. */
export type ModelMode = 'pinned' | 'custom';

const MODE_HINTS: Record<ModelMode, string> = {
  pinned: 'A fixed model version. Notes stay consistent until you pick another one.',
  custom: 'Any model ID the provider accepts, for a model that isn\'t listed.',
};

/** Which picker a saved model ID belongs to. */
export function modelMode(provider: ProviderDescriptor, value: string | undefined): ModelMode {
  if (provider.customModelOnly) return 'custom';
  if (!value || provider.models.some((m) => m.id === value) || provider.olderModels?.some((m) => m.id === value)) {
    return 'pinned';
  }
  return provider.allowCustomModel ? 'custom' : 'pinned';
}

interface ModelCardsProps {
  label: string;
  models: ModelOption[];
  value?: string;
  onChange: (id: string) => void;
}

function ModelCards({ label, models, value, onChange }: ModelCardsProps) {
  return (
    <RadioCardGroup
      label={label}
      options={models}
      value={models.some((m) => m.id === value) ? value : undefined}
      onChange={onChange}
      className="grid grid-cols-1 md:grid-cols-2 gap-16"
      renderOption={(model) => (
        <span className="block">
          <span className="flex flex-wrap items-center gap-8">
            <span className="text-body-sm font-medium text-ink">{model.name}</span>
            <span className="pill-quiet">{model.badge}</span>
          </span>
          <span className="block text-caption text-graphite mt-8">{model.description}</span>
        </span>
      )}
    />
  );
}

interface OlderModelsSectionProps {
  label: string;
  models: ModelOption[];
  value: string;
  onChange: (id: string) => void;
}

function OlderModelsSection({ label, models, value, onChange }: OlderModelsSectionProps) {
  const hasSelectedOlder = models.some((m) => m.id === value);
  const [open, setOpen] = useState(hasSelectedOlder);

  useEffect(() => {
    if (hasSelectedOlder) setOpen(true);
  }, [hasSelectedOlder]);

  if (!models.length) return null;

  return (
    <details open={open} className="group">
      <summary
        onClick={(e) => {
          e.preventDefault();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center gap-8 cursor-pointer list-none text-caption font-medium text-graphite hover:text-ink [&::-webkit-details-marker]:hidden"
      >
        <ChevronRight size={14} strokeWidth={2} className="transition-transform duration-150 group-open:rotate-90" aria-hidden="true" />
        Show older models ({models.length})
      </summary>
      <div className="mt-16">
        <ModelCards label={`${label} (older models)`} models={models} value={value} onChange={onChange} />
      </div>
    </details>
  );
}

/**
 * "Load available models" for providers that can list their server's models (local servers,
 * OpenRouter, …). The result fills a <datalist> the model-ID field suggests from.
 */
function ModelListLoader({ listId, load }: { listId: string; load: () => Promise<Outcome<ProviderModelsResult>> }) {
  const [loading, setLoading] = useState(false);
  const [models, setModels] = useState<ListedModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await load();
      if (res.success) setModels(res.models);
      else setError(res.error);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-16">
        <button type="button" onClick={run} disabled={loading} className="btn-ghost btn-sm">
          {loading
            ? <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />
            : <ListRestart size={14} strokeWidth={2} aria-hidden="true" />}
          {models ? 'Reload available models' : 'Load available models'}
        </button>
        <span className="hint" role="status">
          {error
            ? <span className="text-ink">{error}</span>
            : models && (models.length
              ? `${models.length} model${models.length === 1 ? '' : 's'} found. Start typing in the field to pick one.`
              : 'The server reported no models.')}
        </span>
      </div>
      <datalist id={listId}>
        {(models || []).map((m) => (
          <option key={m.id} value={m.id}>{m.name && m.name !== m.id ? m.name : undefined}</option>
        ))}
      </datalist>
    </div>
  );
}

/**
 * Model picker for a provider: curated cards (plus a collapsible "Show older models"
 * list when `olderModels` is present) and, when the provider allows it, a free-text
 * field for any other model ID.
 *
 * With `toggle`, it shows a Pinned / Custom toggle instead, one picker at a time.
 */
interface ModelSelectProps {
  idPrefix: string;
  label: string;
  provider: ProviderDescriptor;
  value: string;
  onChange: (id: string) => void;
  toggle?: boolean;
  /** Reads the provider's own model list (shown when the descriptor sets `canListModels`). */
  loadModels?: () => Promise<Outcome<ProviderModelsResult>>;
}

export default function ModelSelect({ idPrefix, label, provider, value, onChange, toggle = false, loadModels }: ModelSelectProps) {
  const olderModels = provider.olderModels ?? [];
  const useToggle = toggle && Boolean(provider.allowCustomModel);
  const [mode, setMode] = useState<ModelMode>(() => modelMode(provider, value));
  const savedMode = modelMode(provider, value);

  // Follow outside changes (Discard, a cleared custom field); an empty Custom field keeps its tab.
  useEffect(() => {
    if (savedMode !== 'pinned' || mode !== 'custom') setMode(savedMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const custom = savedMode === 'custom' ? value : '';
  const listId = `${idPrefix}-available-models`;
  const canList = Boolean(provider.canListModels && loadModels);
  const customField = provider.allowCustomModel && (
    <div className="space-y-16">
      <TextField
        id={`${idPrefix}-custom-model`}
        label={useToggle || provider.customModelOnly ? 'Model ID' : 'Custom model ID (optional)'}
        hint={provider.customModelOnly
          ? 'Required: the exact model ID your server serves.'
          : useToggle
            ? `Clear the field to go back to ${provider.defaultModel}.`
            : 'Use a model that isn\'t listed above. Clear the field or pick a card to go back to the curated list.'}
        value={custom}
        list={canList ? listId : undefined}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value.trim() || provider.defaultModel)}
        placeholder={provider.defaultModel || 'e.g. llama-3.3-70b-instruct'}
      />
      {canList && loadModels && <ModelListLoader listId={listId} load={loadModels} />}
    </div>
  );

  if (provider.customModelOnly) return <div className="space-y-16">{customField}</div>;

  if (!useToggle) {
    return (
      <div className="space-y-16">
        <ModelCards label={label} models={provider.models} value={value} onChange={onChange} />
        <OlderModelsSection label={label} models={olderModels} value={value} onChange={onChange} />
        {customField}
      </div>
    );
  }

  const modes: { value: ModelMode; label: string }[] = [
    { value: 'pinned', label: 'Pinned' },
    { value: 'custom', label: 'Custom' },
  ];

  const switchMode = (next: ModelMode) => {
    setMode(next);
    if (next === 'pinned' && savedMode !== 'pinned') onChange(provider.defaultModel);
  };

  return (
    <div className="space-y-16">
      <div className="space-y-8">
        <SegmentedControl
          label={`${label} type`}
          role="radiogroup"
          size="sm"
          options={modes}
          value={mode}
          onChange={switchMode}
        />
        <p className="hint">{MODE_HINTS[mode]}</p>
      </div>
      {mode === 'pinned' && (
        <div className="space-y-16">
          <ModelCards label={label} models={provider.models} value={value} onChange={onChange} />
          <OlderModelsSection label={label} models={olderModels} value={value} onChange={onChange} />
        </div>
      )}
      {mode === 'custom' && customField}
    </div>
  );
}
