import React, { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { TextField, SegmentedControl } from '../../ui/index';
import { RadioCardGroup } from '../SettingsParts';
import type { ModelOption, ProviderDescriptor } from '@shared';

/** Which of the model pickers is showing. */
export type ModelMode = 'latest' | 'pinned' | 'custom';

const MODE_HINTS: Record<ModelMode, string> = {
  pinned: 'A fixed model version. Notes stay consistent until you pick another one.',
  latest: 'Always the newest model in the family. Google can swap the model behind it, with two weeks\' notice for breaking changes, so notes may change without a MeetMind update.',
  custom: 'Any model ID the provider accepts, for a model that isn\'t listed.',
};

/** Which picker a saved model ID belongs to. */
export function modelMode(provider: ProviderDescriptor, value: string | undefined): ModelMode {
  if (provider.latestModels?.some((m) => m.id === value)) return 'latest';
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
 * Model picker for a provider: curated cards (plus a collapsible "Show older models"
 * list when `olderModels` is present) and, when the provider allows it, a free-text
 * field for any other model ID.
 *
 * With `toggle` (or `latestModels`, auto-updating aliases such as `gemini-flash-latest`)
 * it shows a Latest / Pinned / Custom toggle instead, one picker at a time; Latest only
 * appears when the provider has `latestModels`.
 */
interface ModelSelectProps {
  idPrefix: string;
  label: string;
  provider: ProviderDescriptor;
  value: string;
  onChange: (id: string) => void;
  toggle?: boolean;
}

export default function ModelSelect({ idPrefix, label, provider, value, onChange, toggle = false }: ModelSelectProps) {
  const latestModels = provider.latestModels ?? [];
  const olderModels = provider.olderModels ?? [];
  const hasLatest = latestModels.length > 0;
  const useToggle = hasLatest || (toggle && provider.allowCustomModel);
  const [mode, setMode] = useState<ModelMode>(() => modelMode(provider, value));
  const savedMode = modelMode(provider, value);

  // Follow outside changes (Discard, a cleared custom field); an empty Custom field keeps its tab.
  useEffect(() => {
    if (savedMode !== 'pinned' || mode !== 'custom') setMode(savedMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const custom = savedMode === 'custom' ? value : '';
  const customField = provider.allowCustomModel && (
    <TextField
      id={`${idPrefix}-custom-model`}
      label={useToggle ? 'Model ID' : 'Custom model ID (optional)'}
      hint={useToggle
        ? `Clear the field to go back to ${provider.defaultModel}.`
        : 'Use a model that isn\'t listed above. Clear the field or pick a card to go back to the curated list.'}
      value={custom}
      onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value.trim() || provider.defaultModel)}
      placeholder={provider.defaultModel}
    />
  );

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
    ...(hasLatest ? [{ value: 'latest' as const, label: 'Latest' }] : []),
    { value: 'pinned', label: 'Pinned' },
    ...(provider.allowCustomModel ? [{ value: 'custom' as const, label: 'Custom' }] : []),
  ];

  const switchMode = (next: ModelMode) => {
    setMode(next);
    if (next === 'pinned' && savedMode !== 'pinned') onChange(provider.defaultModel);
    if (next === 'latest' && savedMode !== 'latest') onChange(latestModels[0].id);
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
      {mode === 'latest' && <ModelCards label={label} models={latestModels} value={value} onChange={onChange} />}
      {mode === 'custom' && customField}
    </div>
  );
}
