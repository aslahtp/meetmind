// The speakers of a transcript as the "Rename speakers" dialog lists them.

import type { Notes, SpeakerNames, TranscriptSegment } from '@shared';
import { speakerName } from './format';

export interface SpeakerRow {
  /** The label speech-to-text gave ("Speaker 1"), which names are saved against. */
  label: string;
  /** The name the user gave, or '' while the speaker still has its label. */
  name: string;
  /** Something they said, to recognise them by. */
  sample: string;
  /** When they said it, in seconds; null when the transcript has no times. */
  sampleTime: number | null;
  segments: number;
}

const SAMPLE_MIN_WORDS = 5;

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** One row per speaker, in order of first appearance. */
export function speakerRows(transcript: TranscriptSegment[]): SpeakerRow[] {
  const rows = new Map<string, SpeakerRow>();
  for (const segment of transcript) {
    const label = speakerName(segment.speakerLabel || segment.speaker);
    const shown = speakerName(segment.speaker);
    let row = rows.get(label);
    if (!row) {
      row = { label, name: shown === label ? '' : shown, sample: '', sampleTime: null, segments: 0 };
      rows.set(label, row);
    }
    row.segments += 1;
    // The first proper sentence: "Yes." tells nobody who is speaking.
    const text = segment.text?.trim() || '';
    if (text && (!row.sample || (wordCount(row.sample) < SAMPLE_MIN_WORDS && wordCount(text) >= SAMPLE_MIN_WORDS))) {
      row.sample = text;
      const time = segment.startTime;
      row.sampleTime = typeof time === 'number' && Number.isFinite(time) ? time : null;
    }
  }
  return [...rows.values()];
}

/**
 * Names to offer for one speaker: the one the notes guessed for them, then the calendar's attendees.
 * Names other rows already use, and anything that doesn't match what is typed, are left out.
 */
export function speakerSuggestions({
  row,
  values,
  notes,
  attendees,
  limit = 8,
}: {
  row: SpeakerRow;
  /** What every row's field holds now, by label. */
  values: Record<string, string>;
  notes?: Notes | null;
  attendees?: string[];
  limit?: number;
}): string[] {
  const typed = (values[row.label] || '').trim().toLowerCase();
  const taken = new Set(
    Object.entries(values).filter(([label]) => label !== row.label).map(([, name]) => name.trim().toLowerCase()),
  );
  const guess = notes?.participants?.find((p) => p.label === row.label)?.name;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of [guess, ...(attendees || [])]) {
    const name = candidate?.trim();
    const key = name?.toLowerCase();
    if (!name || !key || seen.has(key) || taken.has(key) || key === typed || name === row.label) continue;
    if (typed && !key.includes(typed)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.slice(0, limit);
}

/** The names that differ from what is saved, or null when nothing changed. */
export function changedNames(rows: SpeakerRow[], values: Record<string, string>): SpeakerNames | null {
  const changed = rows.filter((row) => (values[row.label] ?? row.name).trim() !== row.name);
  return changed.length ? Object.fromEntries(changed.map((row) => [row.label, values[row.label].trim()])) : null;
}
