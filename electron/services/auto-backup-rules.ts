// When an automatic backup is due, what it is called and which old ones go. Pure rules (no Electron
// or file access); auto-backup.ts does the work.
//
// Everything the list needs is in the file name, so showing it opens no backup. Names use UTC, which
// has no repeated or skipped hour; days and weeks are counted on the local calendar.

import type { AutoBackup, AutoBackupFrequency, AutoBackupKind } from '../shared';

const FREQUENCIES: AutoBackupFrequency[] = ['meeting', 'daily', 'weekly', 'off'];
const KEEP_DAYS = [30, 90, 365];

const MAX_TODAY = 10;
const DAILY_FOR_DAYS = 7;
/** How long a "Before restore" backup is safe from thinning out, as it is the way to undo one. */
const UNDO_DAYS = 7;

const NAME = /^MeetMind-auto-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(\d+)-(auto|now|update|restore)\.(zip|meetmind)$/;

function normalizeFrequency(value: unknown): AutoBackupFrequency {
  return FREQUENCIES.find((frequency) => frequency === value) ?? 'daily';
}

function normalizeKeepDays(value: unknown): number {
  return KEEP_DAYS.find((days) => days === value) ?? KEEP_DAYS[0];
}

function autoBackupName(kind: AutoBackupKind, meetings: number, encrypted: boolean, now = new Date()) {
  const stamp = now.toISOString().replace(/\.\d+/, '').replace(/[-:]/g, '');
  return `MeetMind-auto-${stamp}-${meetings}-${kind}.${encrypted ? 'meetmind' : 'zip'}`;
}

/** The backup a file name stands for; null for any file MeetMind didn't make by itself. */
function parseAutoBackupName(name: string): AutoBackup | null {
  const match = NAME.exec(name);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, meetings, kind] = match;
  const createdAt = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  if (Number.isNaN(createdAt.getTime())) return null;
  return { id: name, createdAt: createdAt.toISOString(), meetings: Number(meetings), kind: kind as AutoBackupKind };
}

/** An unfinished copy left by a crash. */
const isLeftover = (name: string) => name.endsWith('.partial') && NAME.test(name.slice(0, -'.partial'.length));

function newestFirst(names: string[]): AutoBackup[] {
  return names.map(parseAutoBackupName).filter((b): b is AutoBackup => b !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** Days since 1970 on the local calendar. */
function dayNumber(date: Date) {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}
const weekNumber = (day: number) => Math.floor((day + 3) / 7);   // weeks start on Monday

interface DueInput {
  frequency: AutoBackupFrequency;
  /** ISO time of the newest one; null when there is none. */
  last: string | null;
  now: Date;
  meetingFinished: boolean;
}

/** Whether the schedule asks for a backup. Whether anything changed since the last one is asked separately. */
function isDue({ frequency, last, now, meetingFinished }: DueInput) {
  if (frequency === 'off') return false;
  if (!last || new Date(last) > now) return true;   // the clock may have been wrong
  const days = dayNumber(now) - dayNumber(new Date(last));
  if (frequency === 'weekly') return days >= 7;
  // "After each meeting" also catches edits made without a new meeting, once a day.
  return days >= 1 || (frequency === 'meeting' && meetingFinished);
}

interface ThinOptions {
  now: Date;
  keepDays: number;
  /** Keep the newest however old it is, so there is always one. */
  keepNewest: boolean;
}

/** The backups to delete: today's beyond 10, then all but one a day for a week, then all but one a week. */
function expired(names: string[], { now, keepDays, keepNewest }: ThinOptions): string[] {
  const today = dayNumber(now);
  const taken = new Set<string>();
  let kept = 0;
  return newestFirst(names).filter(({ createdAt, kind }, index) => {
    const day = dayNumber(new Date(createdAt));
    const age = today - day;
    const spare = index === 0 && keepNewest;
    if (kind === 'restore' && age <= UNDO_DAYS) return false;
    if (age <= 0) {
      kept += 1;
      return kept > MAX_TODAY;
    }
    if (age > keepDays) return !spare;
    const place = age <= DAILY_FOR_DAYS ? `day ${day}` : `week ${weekNumber(day)}`;
    if (taken.has(place)) return !spare;
    taken.add(place);
    return false;
  }).map((backup) => backup.id);
}

/** The folder one computer keeps its copies in. `id` tells apart two computers with the same name. */
function computerFolderName(hostname: string, id: string) {
  const name = hostname.replace(/\.local$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `MeetMind backups ${name || 'computer'} ${id}`;
}

export {
  FREQUENCIES, KEEP_DAYS, normalizeFrequency, normalizeKeepDays, autoBackupName, parseAutoBackupName, isLeftover,
  newestFirst, isDue, expired, computerFolderName,
};
