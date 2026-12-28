import React, { useState } from 'react';
import { Search } from 'lucide-react';
import type { BackupMeeting, BackupPreview } from '@shared';
import { CheckBox } from '../ui/index';
import { describeDifference } from '../../lib/backup';
import { formatBytes, formatDate } from '../../lib/format';

const SEARCH_FROM = 8;

/** What is ticked at first: the meetings that aren't here. Replacing one is always a choice. */
export const missingIds = (preview: BackupPreview | null): ReadonlySet<string> => new Set(preview?.missing.map(({ id }) => id));

interface GroupProps {
  title: string;
  hint: string;
  meetings: Array<BackupMeeting & { detail: string | null }>;
  chosen: ReadonlySet<string>;
  onChange: (chosen: ReadonlySet<string>) => void;
}

function Group({ title, hint, meetings, chosen, onChange }: GroupProps) {
  const all = meetings.every(({ id }) => chosen.has(id));
  const set = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  };
  return (
    <section aria-label={title} className="mt-24">
      <div className="flex items-end justify-between gap-16 mb-8">
        <div className="min-w-0">
          <h3 className="text-body-sm font-medium text-ink">{title}</h3>
          <p className="text-caption text-graphite">{hint}</p>
        </div>
        <button type="button" onClick={() => set(meetings.map(({ id }) => id), !all)} className="btn-quiet btn-sm flex-shrink-0">
          {all ? 'Select none' : 'Select all'}
        </button>
      </div>
      <ul className="divide-y divide-graphite/40 border-y border-graphite/40">
        {meetings.map(({ id, title: name, startedAt, audioBytes, detail }) => (
          <li key={id} className="py-8 [&>button]:w-full">
            <CheckBox checked={chosen.has(id)} onChange={(on) => set([id], on)} label={name}>
              <span className="min-w-0 flex-1">
                <span className="block text-body-sm text-ink truncate">{name}</span>
                <span className="block text-caption text-graphite tabular">
                  {[startedAt && formatDate(startedAt), audioBytes > 0 && `Recording, ${formatBytes(audioBytes)}`, detail].filter(Boolean).join(' · ')}
                </span>
              </span>
            </CheckBox>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface RestorePickerProps extends Pick<BackupPreview, 'missing' | 'changed'> {
  chosen: ReadonlySet<string>;
  onChange: (chosen: ReadonlySet<string>) => void;
}

/** The meetings in a backup that aren't here, and those that differ from the ones here. */
export default function RestorePicker({ missing, changed, chosen, onChange }: RestorePickerProps) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const matches = ({ title, startedAt }: BackupMeeting) => !wanted || `${title} ${formatDate(startedAt)}`.toLowerCase().includes(wanted);
  const absent = missing.filter(matches).map((m) => ({ ...m, detail: null }));
  const different = changed.filter(matches).map((m) => ({ ...m, detail: describeDifference(m.differs) }));

  return (
    <>
      {missing.length + changed.length > SEARCH_FROM && (
        <div className="relative mt-24">
          <Search size={16} strokeWidth={1.75} className="absolute left-16 top-1/2 -translate-y-1/2 text-graphite pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            placeholder="Find a meeting…"
            aria-label="Find a meeting in this backup"
            className="input pl-48 text-caption"
          />
        </div>
      )}
      {absent.length > 0 && <Group title="Not on this computer" hint="These are added." meetings={absent} chosen={chosen} onChange={onChange} />}
      {different.length > 0 && (
        <Group title="Different from yours" hint="Tick one to replace yours with the backup’s version." meetings={different} chosen={chosen} onChange={onChange} />
      )}
      {wanted && absent.length + different.length === 0 && <p className="text-caption text-graphite mt-16">No meetings match your search.</p>}
    </>
  );
}
