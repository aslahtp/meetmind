import React, { useState } from 'react';
import { AudioWaveform, BrainCircuit, LifeBuoy } from 'lucide-react';
import { PasswordField, TextField, StatusDot, AvatarTile } from '../../ui/index';
import type { LucideIcon } from 'lucide-react';
import type { CredentialField, ProviderDescriptors, ProviderKind, Outcome, ProviderTestResult } from '@shared';
import { errorMessage } from '../../../lib/errors';
import type { FormChange, ProviderFieldKey, SettingsForm } from '../types';
import { SettingsGroup, KeyGuide, TestAction, RadioCardGroup, ExternalLink } from '../SettingsParts';
import { useApp } from '../../../lib/app-context';
import { isProviderConfigured, findProvider, selectedProvider, groupProviders, needsApiKey } from '../../../lib/providers';
import { providerIcon } from './providerIcons';
import ModelSelect, { modelMode } from './ModelSelect';

interface KindCopy {
  pickerTitle: string;
  pickerDescription: string;
  pickerIcon: LucideIcon;
  providerKey: 'sttService' | 'llmProvider';
  modelsKey: 'sttModels' | 'llmModels';
  modelTitle: string;
  modelDescription: string;
}

// Per-kind wording and the config keys that hold the choice. Everything else comes from the
// provider descriptors, so a new provider needs no change here.
const KINDS: Record<ProviderKind, KindCopy> = {
  stt: {
    pickerTitle: 'Speech-to-text engine',
    pickerDescription: 'Choose which service transcribes your recordings.',
    pickerIcon: AudioWaveform,
    providerKey: 'sttService',
    modelsKey: 'sttModels',
    modelTitle: 'Transcription model',
    modelDescription: 'The model this engine uses to transcribe.',
  },
  llm: {
    pickerTitle: 'Note generation provider',
    pickerDescription: 'Choose which AI turns transcripts into meeting notes.',
    pickerIcon: BrainCircuit,
    providerKey: 'llmProvider',
    modelsKey: 'llmModels',
    modelTitle: 'Model',
    modelDescription: 'The primary model used to write notes.',
  },
};

// A descriptor's `configKey` names one of the provider fields in config (`ProviderConfigFields`).
const fieldKey = (field: CredentialField) => field.configKey as ProviderFieldKey;

interface ProviderFieldsProps {
  kind: ProviderKind;
  providerId: string;
  fields: CredentialField[];
  form: SettingsForm;
  onChange: FormChange;
}

function ProviderFields({ kind, providerId, fields, form, onChange }: ProviderFieldsProps) {
  return fields.map((field) => {
    const id = `${kind}-${providerId}-${field.configKey}`;
    const key = fieldKey(field);
    if (field.type === 'select') {
      const hintId = typeof field.hint === 'string' ? `${id}-hint` : undefined;
      return (
        <div key={field.configKey}>
          <label htmlFor={id} className="label">{field.label}</label>
          <select
            id={id}
            aria-describedby={hintId}
            value={form[key] || field.defaultValue || ''}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => onChange(key, e.target.value)}
            className="input"
          >
            {(field.choices || []).map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
          {typeof field.hint === 'string' && <p id={hintId} className="hint mt-8">{field.hint}</p>}
        </div>
      );
    }
    const Field = field.type === 'password' ? PasswordField : TextField;
    return (
      <Field
        key={field.configKey}
        id={id}
        label={field.label}
        hint={typeof field.hint === 'string' ? field.hint : undefined}
        value={form[key] || ''}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(key, e.target.value)}
        placeholder={field.placeholder}
      />
    );
  });
}

/** Cross-provider fallback: optional provider + model tried when the primary fails. */
interface FallbackPickerProps {
  providers: ProviderDescriptors;
  form: SettingsForm;
  onChange: FormChange;
}

function FallbackPicker({ providers, form, onChange }: FallbackPickerProps) {
  const fb = form.llmFallback || {};
  const fbProvider = findProvider(providers, 'llm', fb.provider);
  const fbOlder = fbProvider?.olderModels ?? [];
  const hasGroups = fbOlder.length > 0;

  const setFallbackProvider = (id: string) => {
    const p = findProvider(providers, 'llm', id);
    onChange('llmFallback', p ? { provider: p.id, model: p.defaultModel } : {});
  };

  return (
    <SettingsGroup
      title="Fallback"
      description="If the primary model fails (for example a rate limit or outage), MeetMind retries automatically with this one."
      icon={<LifeBuoy size={20} strokeWidth={1.75} className="text-ink" />}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-16">
        <div>
          <label htmlFor="llm-fallback-provider" className="label">Fallback provider</label>
          <select
            id="llm-fallback-provider"
            value={fbProvider?.id || ''}
            onChange={(e) => setFallbackProvider(e.target.value)}
            className="input"
          >
            <option value="">None (disabled)</option>
            {groupProviders(providers.llm, 'llm').map((g) => (
              <optgroup key={g.id} label={g.label}>
                {g.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {fbProvider && (
          <div>
            <label htmlFor="llm-fallback-model" className="label">Fallback model</label>
            <select
              id="llm-fallback-model"
              value={fb.model || fbProvider.defaultModel}
              onChange={(e) => onChange('llmFallback', { provider: fbProvider.id, model: e.target.value })}
              className="input"
            >
              {hasGroups ? (
                <>
                  <optgroup label="Current">
                    {fbProvider.models.map((m) => (
                      <option key={m.id} value={m.id}>{m.badge ? `${m.name} — ${m.badge}` : m.name}</option>
                    ))}
                  </optgroup>
                  {fbOlder.length > 0 && (
                    <optgroup label="Older">
                      {fbOlder.map((m) => (
                        <option key={m.id} value={m.id}>{m.badge ? `${m.name} — ${m.badge}` : m.name}</option>
                      ))}
                    </optgroup>
                  )}
                </>
              ) : fbProvider.models.map((m) => (
                <option key={m.id} value={m.id}>{m.badge ? `${m.name} — ${m.badge}` : m.name}</option>
              ))}
              {fb.model && modelMode(fbProvider, fb.model) === 'custom' && (
                <option value={fb.model}>{fb.model} (custom)</option>
              )}
              {!fb.model && fbProvider.customModelOnly && (
                <option value="">Set a model in {fbProvider.name}'s own settings</option>
              )}
            </select>
          </div>
        )}
      </div>
      {fbProvider && !isProviderConfigured(fbProvider, form) && (
        <p className="hint" role="status">
          {needsApiKey(fbProvider)
            ? `${fbProvider.name} has no API key yet, so the fallback is skipped until you add one in its own settings.`
            : `${fbProvider.name} isn't set up yet, so the fallback is skipped until you set it up in its own settings.`}
        </p>
      )}
    </SettingsGroup>
  );
}

/**
 * Generic settings for one provider kind: engine picker, credentials, model and connection test.
 * `kind` is 'stt' or 'llm'; the descriptors come from the main process via the app context.
 */
interface ProviderSectionProps {
  kind: ProviderKind;
  form: SettingsForm;
  onChange: FormChange;
}

export default function ProviderSection({ kind, form, onChange }: ProviderSectionProps) {
  const { providers } = useApp();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<Outcome<ProviderTestResult> | null>(null);

  const k = KINDS[kind];
  if (!providers) return null;

  const groups = groupProviders(providers[kind], kind);
  const provider = selectedProvider(providers, kind, form);
  if (!provider) return null;
  const models = form[k.modelsKey] || {};
  const model = models[provider.id] || provider.defaultModel;
  const PickerIcon = k.pickerIcon;
  const ProviderIcon = providerIcon(provider.icon);
  const link = provider.credentials.find((f) => f.link)?.link;

  const setModel = (id: string) => {
    onChange(k.modelsKey, { ...models, [provider.id]: id });
    setResult(null);
  };

  const handleFieldChange: FormChange = (key, val) => {
    setResult(null);
    onChange(key, val);
  };

  /** The provider's (possibly unsaved) credential and option values. */
  const formValues = () => {
    const values: Record<string, string> = {};
    for (const f of [...provider.credentials, ...(provider.options || [])]) {
      values[f.configKey] = form[fieldKey(f)] || f.defaultValue || '';
    }
    return values;
  };

  const handleTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await window.meetmind.providers.test({ kind, id: provider.id, values: formValues(), model }));
    } catch (err) {
      setResult({ success: false, error: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-24">
      <SettingsGroup
        title={k.pickerTitle}
        description={k.pickerDescription}
        icon={<PickerIcon size={20} strokeWidth={1.75} className="text-ink" />}
      >
        <RadioCardGroup
          label={k.pickerTitle}
          options={groups.flatMap((g) => g.providers)}
          groups={groups.map((g) => ({ id: g.id, label: g.label, options: g.providers }))}
          value={provider.id}
          onChange={(id) => { onChange(k.providerKey, id); setResult(null); }}
          className="space-y-32"
          groupClassName="grid grid-cols-1 lg:grid-cols-2 gap-16"
          renderOption={(p) => {
            const Icon = providerIcon(p.icon);
            const ready = isProviderConfigured(p, form);
            const keyed = needsApiKey(p);
            return (
              <span className="flex items-start gap-16">
                <AvatarTile size={40}>
                  <Icon size={20} />
                </AvatarTile>
                <span className="flex-1 min-w-0 block">
                  <span className="flex flex-wrap items-center gap-8">
                    <span className="text-body-sm font-medium text-ink">{p.name}</span>
                    {p.badge && <span className="pill-quiet">{p.badge}</span>}
                  </span>
                  <span className="block text-caption text-graphite mt-8">{p.description}</span>
                  <span className="flex flex-wrap items-center gap-8 mt-8">
                    <span className="pill">
                      <StatusDot tone={ready ? 'ok' : 'neutral'} />
                      {keyed ? (ready ? 'Key set' : 'No key') : (ready ? 'Local' : 'Not set')}
                    </span>
                    {p.pricing && <span className="text-caption text-graphite">{p.pricing}</span>}
                  </span>
                </span>
              </span>
            );
          }}
        />
      </SettingsGroup>

      <SettingsGroup
        title={`${provider.name} credentials`}
        icon={<ProviderIcon size={20} />}
        aside={link && <ExternalLink href={link.href}>{link.label}</ExternalLink>}
      >
        <div className="space-y-16">
          <ProviderFields kind={kind} providerId={provider.id} fields={provider.credentials} form={form} onChange={handleFieldChange} />
          <KeyGuide steps={provider.guide} title={needsApiKey(provider) ? undefined : 'How to set it up'} />
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={k.modelTitle}
        description={k.modelDescription}
        icon={<BrainCircuit size={20} strokeWidth={1.75} className="text-ink" />}
      >
        <ModelSelect
          key={provider.id}
          idPrefix={`${kind}-${provider.id}`}
          label={`${provider.name} model`}
          provider={provider}
          value={model}
          onChange={setModel}
          toggle={kind === 'llm'}
          loadModels={provider.canListModels ? () => window.meetmind.providers.listModels({ kind, id: provider.id, values: formValues() }) : undefined}
        />
        {provider.options && provider.options.length > 0 && (
          <div className="rule pt-24 space-y-16">
            <ProviderFields kind={kind} providerId={provider.id} fields={provider.options} form={form} onChange={handleFieldChange} />
          </div>
        )}
        {provider.capabilities?.diarization === false && (
          <p className="hint">This engine does not identify speakers, so every line is labelled "Speaker 1".</p>
        )}
        <TestAction
          onClick={handleTest}
          testing={testing}
          label={`Test ${provider.name} connection`}
          result={result}
          successLabel={`${provider.name} verified`}
        />
      </SettingsGroup>

      {kind === 'llm' && <FallbackPicker providers={providers} form={form} onChange={onChange} />}
    </div>
  );
}
