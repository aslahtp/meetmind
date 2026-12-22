import React, { useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { Notes, SpeakerNames, TranscriptSegment } from '@shared';
import { Dialog, StatusDot } from '../ui/index';
import { errorMessage } from '../../lib/errors';
import { formatClock, plural } from '../../lib/format';
import { changedNames, speakerRows, speakerSuggestions } from '../../lib/speakers';

export interface RenameSpeakersDialogProps {
  transcript: TranscriptSegment[];
  notes: Notes | null;
  /** Names to suggest, e.g. the calendar event's attendees. */
  attendees?: string[];
  /** Settings › Notes: the notes are written again once the names are saved. */
  regenerates: boolean;
  onClose: () => void;
  /** Saves the names. Resolves with an error message to show, or null once saved. */
  onSave: (names: SpeakerNames) => Promise<string | null>;
}

/** Names every speaker of a meeting at once. Mounted only while open, so it always starts from what is saved. */
export default function RenameSpeakersDialog({ transcript, notes, attendees, regenerates, onClose, onSave }: RenameSpeakersDialogProps) {
  const [rows] = useState(() => speakerRows(transcript));
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.label, r.name])));
  const [activeLabel, setActiveLabel] = useState(rows[0]?.label);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const names = useMemo(() => changedNames(rows, values), [rows, values]);

  const setValue = (label: string, value: string) => setValues((prev) => ({ ...prev, [label]: value }));

  const save = async () => {
    if (!names || saving) return;
    setSaving(true);
    setError(null);
    try {
      const failure = await onSave(names);
      if (failure) setError(failure);
      else onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const saveLabel = regenerates ? 'Save and regenerate notes' : 'Save names';
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!saving}
      title="Rename speakers"
      description="Names replace the labels in the transcript and the notes. Clear a name to bring its label back."
      initialFocusRef={firstInputRef}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={saving} className="btn-ghost btn-sm">Cancel</button>
          <button type="submit" form="rename-speakers" disabled={saving || !names} className="btn-ink btn-sm">
            {saving && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
            {saving ? 'Saving…' : saveLabel}
          </button>
        </>
      }
    >
      <form id="rename-speakers" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ul className="divide-y divide-graphite/40">
          {rows.map((row, idx) => {
            const inputId = `speaker-name-${idx}`;
            const suggestions = row.label === activeLabel && !saving
              ? speakerSuggestions({ row, values, notes, attendees })
              : [];
            return (
              <li key={row.label} className="py-16 first:pt-0" onFocus={() => setActiveLabel(row.label)}>
                <div className="flex items-baseline justify-between gap-16 mb-8">
                  <label htmlFor={inputId} className="label mb-0">{row.label}</label>
                  <span className="hint tabular flex-shrink-0">{plural(row.segments, 'segment')}</span>
                </div>
                <input
                  id={inputId}
                  ref={idx === 0 ? firstInputRef : undefined}
                  type="text"
                  className="input"
                  value={values[row.label]}
                  onChange={(e) => setValue(row.label, e.target.value)}
                  placeholder="Name"
                  maxLength={80}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={saving}
                  aria-describedby={row.sample ? `${inputId}-sample` : undefined}
                />
                {suggestions.length > 0 && (
                  <div role="group" aria-label={`Suggested names for ${row.label}`} className="flex flex-wrap gap-8 mt-8">
                    {suggestions.map((name) => (
                      <button key={name} type="button" className="pill max-w-full" onClick={() => setValue(row.label, name)}>
                        <span className="truncate">{name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {row.sample && (
                  <p id={`${inputId}-sample`} className="hint mt-8 truncate" title={row.sample}>
                    {row.sampleTime != null && <span className="tabular">{formatClock(row.sampleTime)} · </span>}
                    “{row.sample}”
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </form>
      {regenerates && notes?._editedAt && (
        <p className="flex items-start gap-8 text-caption text-ink mt-8">
          <StatusDot tone="warning" className="mt-4" />
          Regenerating replaces the current notes, so your edits to them will be lost.
        </p>
      )}
      {error && (
        <p className="flex items-start gap-8 text-caption text-signal mt-16" role="alert">
          <StatusDot tone="error" className="mt-4" />
          {error}
        </p>
      )}
    </Dialog>
  );
}
