// Naming a meeting's speakers: "Speaker 1" becomes "Anil" in the transcript and in the notes already
// written. Pure (no Electron imports), so it's unit-testable.
//
// Each renamed segment keeps the label speech-to-text gave it in `speakerLabel`, so a name can be
// changed or cleared later, and two speakers given the same name can be told apart again.

import type { Notes, NotesParticipant, SpeakerNames, TranscriptSegment } from '../shared';

const MAX_NAME_LENGTH = 80;

/** What `applySpeakerNames` returns; `changed` is false when every speaker already had its name. */
export interface RenamedSpeakers {
  transcript: TranscriptSegment[];
  notes: Notes | null;
  changed: boolean;
}

/** One speaker whose displayed name changes. */
interface Change {
  /** The label speech-to-text gave, e.g. "Speaker 1". */
  label: string;
  /** The name shown until now (the label itself when it was never renamed). */
  from: string;
  to: string;
  /** `from` belongs to another speaker too, so its mentions in the notes can't be told apart. */
  shared: boolean;
}

/** One line without invisible marks or the characters that break Markdown tables and HTML. */
function cleanSpeakerName(raw: unknown) {
  const oneLine = String(raw ?? '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '')
    .replace(/[|<>`]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  return Array.from(oneLine).slice(0, MAX_NAME_LENGTH).join('').trim();
}

/** A stored label as the app shows it (same rule as `speakerName` in renderer/lib/format.ts). */
function displayLabel(raw: unknown) {
  const label = raw != null ? String(raw).trim() : '';
  if (!label) return 'Speaker';
  return /^([A-Z]|\d+)$/.test(label) ? `Speaker ${label}` : label;
}

/** The label speech-to-text gave this segment's speaker, whatever it has been renamed to. */
function originalLabel(segment: TranscriptSegment) {
  return displayLabel(segment.speakerLabel || segment.speaker);
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces whole names only ("Speaker 1" is not part of "Speaker 10"), all in one pass, so swapping
 * two names works. The new names are matched too, and left alone: replacing "Rahul" with
 * "Rahul Nair" must not turn an existing "Rahul Nair" into "Rahul Nair Nair".
 */
function createReplacer(replacements: Map<string, string>) {
  const targets = new Map(replacements);
  for (const name of replacements.values()) if (!targets.has(name)) targets.set(name, name);
  const names = [...targets.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  if (!replacements.size) return (text: string) => text;
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${names.join('|')})(?![\\p{L}\\p{M}\\p{N}_])`, 'gu');
  return (text: string) => text.replace(pattern, (match) => targets.get(match) ?? match);
}

/** `replace` applied to every string in `value`; app-made stamps (`_llmModel`, …) stay as they are. */
function mapStrings(value: unknown, replace: (text: string) => string): unknown {
  if (typeof value === 'string') return replace(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, replace));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    const stamp = key.startsWith('_') && key !== '_rawMarkdown' && key !== '_rawResponse';
    return [key, stamp ? entry : mapStrings(entry, replace)];
  }));
}

function toParticipant(change: Change, existing: NotesParticipant = {}): NotesParticipant {
  // Cleared: back to an unnamed speaker.
  if (change.to === change.label) {
    return { ...existing, label: change.label, name: null, identity_confidence: 'unknown' };
  }
  return { ...existing, label: change.to, name: change.to, identity_confidence: 'confirmed' };
}

function renameParticipants(participants: NotesParticipant[], changes: Change[], stillUsed: Set<string>) {
  const next: NotesParticipant[] = [];
  const placed = new Set<Change>();
  for (const participant of participants) {
    const byLabel = changes.filter((c) => participant.label === c.label || participant.label === c.from);
    // Matched by name only when its label isn't another speaker's.
    const matches = byLabel.length || !participant.name || (participant.label && stillUsed.has(participant.label))
      ? byLabel
      : changes.filter((c) => participant.name === c.from);
    if (!matches.length) {
      next.push(participant);
      continue;
    }
    // A name two speakers shared stays for the ones that keep it.
    if (matches.some((c) => c.shared && participant.label !== c.label) && stillUsed.has(matches[0].from)) next.push(participant);
    for (const change of matches) {
      if (placed.has(change)) continue;
      placed.add(change);
      next.push(toParticipant(change, matches.length === 1 && !change.shared ? participant : {}));
    }
  }
  // Two speakers given one name are one person.
  const seen = new Set<string>();
  return next.filter((participant) => {
    const key = participant.name || participant.label || '';
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renameInNotes(notes: Notes, changes: Change[], stillUsed: Set<string>): Notes {
  const participants = Array.isArray(notes.participants) ? notes.participants : [];
  const replacements = new Map<string, string>();
  for (const change of changes) {
    if (!change.shared) replacements.set(change.from, change.to);
    // Notes can still say "Speaker 1" after an earlier rename (e.g. the user typed it).
    if (!replacements.has(change.label) && !stillUsed.has(change.label)) replacements.set(change.label, change.to);
  }
  // A name the LLM guessed for a speaker the user has now named, unless someone else has it.
  for (const participant of participants) {
    const guess = participant.name?.trim();
    const change = changes.find((c) => !c.shared && (participant.label === c.label || participant.label === c.from));
    if (!guess || !change || replacements.has(guess) || stillUsed.has(guess)) continue;
    if (participants.some((p) => p !== participant && p.name === guess)) continue;
    replacements.set(guess, change.to);
  }

  // "Speaker" alone is an ordinary word: it is only replaced where the whole field is the label.
  const inText = new Map([...replacements].filter(([from, to]) => from !== to && from !== 'Speaker'));
  const replaceText = createReplacer(inText);
  const { participants: _participants, attendees, action_items: actionItems, ...rest } = notes;
  const next = mapStrings(rest, replaceText) as Notes;

  if (Array.isArray(actionItems)) {
    next.action_items = actionItems.map((item) => {
      const renamed = mapStrings(item, replaceText) as typeof item;
      const owner = item?.owner?.trim();
      return owner && replacements.has(owner) ? { ...renamed, owner: replacements.get(owner) } : renamed;
    });
  }
  if ('participants' in notes) next.participants = renameParticipants(participants, changes, stillUsed);
  if (next.participants?.length) {
    next.attendees = next.participants.map((p) => p.name || p.label || '').filter(Boolean);
  } else if (Array.isArray(attendees)) {
    next.attendees = [...new Set(attendees.map((name) => replacements.get(name) ?? replaceText(name)))];
  }
  return next;
}

/**
 * Names speakers in a transcript and its notes. `names` maps a speaker's original label to a name;
 * an empty name brings the label back, and speakers left out keep theirs. Returns new objects.
 */
function applySpeakerNames(
  transcript: TranscriptSegment[],
  notes: Notes | null | undefined,
  names: SpeakerNames
): RenamedSpeakers {
  const wanted = new Map(Object.entries(names).map(([label, name]) => [displayLabel(label), cleanSpeakerName(name)]));
  const current = new Map<string, string>();
  for (const segment of transcript) {
    const label = originalLabel(segment);
    if (!current.has(label)) current.set(label, displayLabel(segment.speaker));
  }

  const nextName = (label: string) => (wanted.has(label) ? wanted.get(label) || label : current.get(label) ?? label);
  const changes: Change[] = [];
  const stillUsed = new Set<string>();
  for (const [label, from] of current) {
    const to = nextName(label);
    if (to === from) stillUsed.add(from);
    else changes.push({ label, from, to, shared: false });
  }
  for (const change of changes) {
    change.shared = stillUsed.has(change.from)
      || changes.some((other) => other !== change && other.from === change.from && other.to !== change.to);
  }
  if (!changes.length) return { transcript, notes: notes ?? null, changed: false };

  const renamed = transcript.map((segment) => {
    const label = originalLabel(segment);
    const { speakerLabel: _speakerLabel, ...rest } = segment;
    const name = nextName(label);
    return name === label ? { ...rest, speaker: label } : { ...rest, speaker: name, speakerLabel: label };
  });
  return {
    transcript: renamed as TranscriptSegment[],
    notes: notes && typeof notes === 'object' ? renameInNotes(notes, changes, stillUsed) : null,
    changed: true,
  };
}

export { applySpeakerNames, cleanSpeakerName, displayLabel };
