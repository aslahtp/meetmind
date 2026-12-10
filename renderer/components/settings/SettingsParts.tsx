import React, { useId, useRef } from 'react';
import { Check, ChevronRight, ExternalLink as ExternalLinkIcon, Loader2, PlugZap, RotateCw } from 'lucide-react';
import { StatusDot } from '../ui/index';
import { KEY_GUIDES } from './data';
import type { Outcome } from '@shared';
import type { GuideStepItem } from './types';

export function openExternal(url: string) {
  window.meetmind?.shell?.openExternal(url);
}

// ── Group card: a titled section of settings ──────────────────────────────────
interface SettingsGroupProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  aside?: React.ReactNode;
  children?: React.ReactNode;
}

export function SettingsGroup({ title, description, icon, aside, children }: SettingsGroupProps) {
  return (
    <section className="card">
      <header className="flex items-start justify-between gap-16">
        <div className="flex items-start gap-16 min-w-0">
          {icon && <span className="mt-4 flex-shrink-0">{icon}</span>}
          <div className="min-w-0">
            <h2 className="text-subheading font-medium text-ink">{title}</h2>
            {description && <p className="text-caption text-graphite mt-4">{description}</p>}
          </div>
        </div>
        {aside && <div className="flex-shrink-0">{aside}</div>}
      </header>
      <div className="mt-24 space-y-24">{children}</div>
    </section>
  );
}

// ── Row: label + description on the left, control on the right ────────────────
interface SettingRowProps {
  label: React.ReactNode;
  description?: React.ReactNode;
  /** Id of the control the label belongs to. */
  htmlFor?: string;
  children?: React.ReactNode;
}

export function SettingRow({ label, description, htmlFor, children }: SettingRowProps) {
  return (
    <div className="flex items-center justify-between gap-24">
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-body-sm font-medium text-ink cursor-pointer">{label}</label>
        ) : (
          <p className="text-body-sm font-medium text-ink">{label}</p>
        )}
        {description && <p className="text-caption text-graphite mt-4">{description}</p>}
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  );
}

export function RowList({ children }: { children?: React.ReactNode }) {
  return <div className="divide-y divide-graphite/40 [&>*]:py-16 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">{children}</div>;
}

// ── Quiet external link ───────────────────────────────────────────────────────
interface ExternalLinkProps {
  href: string;
  children?: React.ReactNode;
}

export function ExternalLink({ href, children }: ExternalLinkProps) {
  return (
    <button
      type="button"
      onClick={() => openExternal(href)}
      className="inline-flex items-center gap-4 text-caption font-medium text-ink underline underline-offset-4 hover:text-graphite"
    >
      {children}
      <ExternalLinkIcon size={14} strokeWidth={1.75} aria-hidden="true" />
      <span className="sr-only">(opens in browser)</span>
    </button>
  );
}

// ── "How to get a key" disclosure with numbered steps ─────────────────────────
// `steps` (from a provider descriptor) wins; `provider` looks up the static guides in data.ts.
interface KeyGuideProps {
  steps?: GuideStepItem[];
  provider?: keyof typeof KEY_GUIDES;
  title?: string;
}

export function KeyGuide({ steps: stepsProp, provider, title = 'How to get a key' }: KeyGuideProps) {
  const steps: GuideStepItem[] | undefined = stepsProp || (provider ? KEY_GUIDES[provider] : undefined);
  if (!steps?.length) return null;
  return (
    <details className="group">
      <summary className="inline-flex items-center gap-8 cursor-pointer list-none text-caption font-medium text-graphite hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} strokeWidth={2} className="transition-transform duration-150 group-open:rotate-90" aria-hidden="true" />
        {title}
      </summary>
      <GuideSteps steps={steps} className="mt-16" />
    </details>
  );
}

// Numbered steps: { text, url?, hint? }.
interface GuideStepsProps {
  steps: GuideStepItem[];
  className?: string;
}

export function GuideSteps({ steps, className = '' }: GuideStepsProps) {
  return (
    <ol className={`space-y-16 ${className}`}>
      {steps.map((s, idx) => (
        <li key={idx} className="flex items-start gap-16">
          <span className="step-badge-num border border-ink flex-shrink-0" aria-hidden="true">{idx + 1}</span>
          <div className="min-w-0 text-caption text-graphite">
            <span className="sr-only">Step {idx + 1}: </span>
            <span className="text-ink">{s.text}</span>
            {s.url && (
              <span className="ml-8">
                <ExternalLink href={s.url}>Open</ExternalLink>
              </span>
            )}
            {s.hint && <p className="mt-4">{s.hint}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ── Test button + inline result ───────────────────────────────────────────────
type ConnectionOutcome = Outcome<{ model?: string; latencyMs?: number }>;

function formatLatency(ms: number | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

interface TestResultProps {
  result: ConnectionOutcome | null;
  successLabel?: string;
}

export function TestResult({ result, successLabel = 'Connected' }: TestResultProps) {
  if (!result) return null;
  const latency = result.success ? formatLatency(result.latencyMs) : null;
  return result.success ? (
    <span className="inline-flex items-center gap-8 text-caption text-ink fade-in" role="status">
      <StatusDot tone="ok" className="proc-pop" />
      <span>{successLabel}</span>
      {latency && <span className="text-graphite tabular">· {latency}</span>}
    </span>
  ) : (
    <span className="inline-flex items-start gap-8 text-caption text-signal fade-in" role="alert">
      <StatusDot tone="error" className="mt-4" />
      <span>{result.error || 'Connection failed'}</span>
    </span>
  );
}

interface TestActionProps {
  onClick: () => void;
  testing: boolean;
  label: React.ReactNode;
  result: ConnectionOutcome | null;
  successLabel?: string;
  icon?: React.ReactNode;
}

export function TestAction({ onClick, testing, label, result, successLabel, icon }: TestActionProps) {
  return (
    <div className="flex flex-wrap items-center gap-16">
      <button type="button" onClick={onClick} disabled={testing} className="group/test btn-ghost btn-sm">
        {testing ? (
          <>
            <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />
            Testing…
          </>
        ) : result ? (
          <>
            <RotateCw
              size={14}
              strokeWidth={1.75}
              className="transition-transform duration-200 group-hover/test:rotate-45"
              aria-hidden="true"
            />
            {label}
          </>
        ) : (
          <>
            {icon || (
              <PlugZap
                size={14}
                strokeWidth={1.75}
                className="transition-transform duration-150 group-hover/test:scale-110"
                aria-hidden="true"
              />
            )}
            {label}
          </>
        )}
      </button>
      <TestResult result={result} successLabel={successLabel} />
    </div>
  );
}

// ── Radio card group — keyboard operable (arrows move + select) ───────────────
interface RadioCardGroupProps<T extends { id: string }> {
  label: string;
  options: T[];
  value?: T['id'];
  onChange: (id: T['id']) => void;
  renderOption: (option: T, selected: boolean) => React.ReactNode;
  className?: string;
  /**
   * Show the options under headings. `options` must list them in the same order; arrow keys
   * still move through every option as one radio group.
   */
  groups?: Array<{ id: string; label: string; options: T[] }>;
  /** Class of each group's option grid (with `groups`). */
  groupClassName?: string;
}

export function RadioCardGroup<T extends { id: string }>({
  label, options, value, onChange, renderOption, className = '', groups, groupClassName = '',
}: RadioCardGroupProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIdx = Math.max(0, options.findIndex((o) => o.id === value));
  const groupId = useId();

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const dir = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    const next = (idx + dir + options.length) % options.length;
    refs.current[next]?.focus();
    onChange(options[next].id);
  };

  const renderCard = (opt: T) => {
    const idx = options.indexOf(opt);
    const selected = opt.id === value;
    return (
      <button
        key={opt.id}
        ref={(el) => { refs.current[idx] = el; }}
        type="button"
        role="radio"
        aria-checked={selected}
        tabIndex={idx === selectedIdx ? 0 : -1}
        onClick={() => onChange(opt.id)}
        onKeyDown={(e) => onKeyDown(e, idx)}
        className={`w-full text-left flex items-start gap-16 rounded-card bg-paper transition-colors duration-150 ${
          selected ? 'border-2 border-ink p-[23px]' : 'border border-ink p-24 hover:bg-ink/[0.04]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`mt-4 inline-flex items-center justify-center w-24 h-24 flex-shrink-0 rounded-full border border-ink ${
            selected ? 'bg-ink text-paper' : 'bg-paper'
          }`}
        >
          {selected && <Check size={14} strokeWidth={2.5} />}
        </span>
        <span className="flex-1 min-w-0">{renderOption(opt, selected)}</span>
      </button>
    );
  };

  if (groups) {
    return (
      <div role="radiogroup" aria-label={label} className={className}>
        {groups.map((g) => (
          <div key={g.id} role="group" aria-labelledby={`${groupId}-${g.id}`}>
            <p id={`${groupId}-${g.id}`} className="eyebrow mb-16">{g.label}</p>
            <div className={groupClassName}>{g.options.map(renderCard)}</div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {options.map(renderCard)}
    </div>
  );
}
