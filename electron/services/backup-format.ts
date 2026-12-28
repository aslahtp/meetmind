// What a backup holds and what restoring one changes. Pure rules (no Electron or file access);
// backup.ts does the reading and writing. A backup may come from another computer, so everything in
// it is checked here before use.
//
// The file is a zip: manifest.json, meetings.json, settings.json (optional) and audio/<meeting id>.<ext>.

import type { Config, MeetingPart, Session, SessionStatus } from '../shared';
import { sanitizeCalendarEvent } from '../calendar/event-context';
import { sanitizeSources } from '../calendar/calendar-sources';
import { BackupError, DAMAGED } from './backup-crypto';
import { sanitizeNotes, sanitizeTranscript } from './notes-sanitize';
import { AUDIO_EXTENSIONS, isRecordingId } from './storage-rules';
import { sanitizePauses } from './transcript-pauses';

const FORMAT = 'meetmind-backup';
const FORMAT_VERSION = 1;

interface Manifest {
  format: typeof FORMAT;
  version: number;
  createdAt: string;
  appVersion: string;
}

/** settings.json: ordinary settings, and credentials when the backup has a password. */
interface SavedSettings {
  settings: Record<string, unknown>;
  keys?: Record<string, unknown>;
}

// Settings that describe this computer, not the user. "Keep recordings" and the automatic backups are
// among them: restoring a short period, or "Off", would delete audio or backups, or stop making them.
const COMPUTER_SETTINGS = new Set<string>([
  'systemAudioDevice', 'micDevice', 'macCaptureStrategy', 'pdfExportDir', 'autoLaunch', 'websocketPort',
  'googleCloudStorageKeyPath', 'onboardingComplete', 'recordingRetentionDays',
  'autoBackup', 'autoBackupKeepDays', 'autoBackupFolder',
] satisfies Array<keyof Config>);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function newManifest(appVersion: string, now = new Date()): Manifest {
  return { format: FORMAT, version: FORMAT_VERSION, createdAt: now.toISOString(), appVersion };
}

function readManifest(value: unknown): Manifest {
  if (!isObject(value) || value.format !== FORMAT || typeof value.version !== 'number') {
    throw new BackupError('This isn’t a MeetMind backup.');
  }
  if (value.version > FORMAT_VERSION) {
    throw new BackupError('This backup was made by a newer version of MeetMind. Update MeetMind to restore it.');
  }
  const createdAt = typeof value.createdAt === 'string' && !Number.isNaN(Date.parse(value.createdAt)) ? value.createdAt : '';
  return { format: FORMAT, version: value.version, createdAt, appVersion: String(value.appVersion ?? '').slice(0, 40) };
}

/** `audio/<id>.wav` → the meeting's id and extension; null for any other name. */
function parseAudioName(name: string) {
  const match = /^audio\/([^/\\]+)(\.[a-z0-9]+)$/.exec(name);
  if (!match || !isRecordingId(match[1]) || !AUDIO_EXTENSIONS.includes(match[2])) return null;
  return { id: match[1], ext: match[2] };
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
const date = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);

/** One meeting from meetings.json, or null when it has no usable id. Its audio is linked separately. */
function readMeeting(value: unknown): Session | null {
  if (!isObject(value) || !isRecordingId(value.id)) return null;
  const notes = isObject(value.notes) ? sanitizeNotes(value.notes) as Session['notes'] : null;
  const finished = value.status === 'complete' || value.status === 'error';
  // Nothing goes on processing it here, so a meeting caught halfway becomes one to retry.
  const status: SessionStatus = finished ? value.status as SessionStatus : notes ? 'complete' : 'error';
  const platform = value.meeting_platform;
  return {
    id: value.id,
    title: text(value.title) || 'Untitled Meeting',
    meeting_title: text(value.meeting_title),
    meeting_url: text(value.meeting_url),
    meeting_platform: platform === 'meet' || platform === 'zoom' || platform === 'teams' ? platform : null,
    started_at: date(value.started_at),
    ended_at: date(value.ended_at),
    duration_seconds: typeof value.duration_seconds === 'number' && value.duration_seconds >= 0 ? value.duration_seconds : null,
    audio_path: null,
    transcript: sanitizeTranscript(value.transcript),
    notes,
    notion_page_url: text(value.notion_page_url),
    status,
    last_error: status === 'complete' ? null : text(value.last_error) || 'This meeting was still being processed when it was backed up.',
    audio_deleted_at: date(value.audio_deleted_at),
    source: text(value.source),
    calendar_event: sanitizeCalendarEvent(value.calendar_event),
    pauses: sanitizePauses(value.pauses),
  };
}

function readMeetings(value: unknown): Session[] {
  if (!Array.isArray(value)) throw new BackupError(DAMAGED);
  const byId = new Map<string, Session>();
  for (const item of value) {
    const meeting = readMeeting(item);
    if (meeting && !byId.has(meeting.id)) byId.set(meeting.id, meeting);
  }
  return [...byId.values()];
}

/** JSON that doesn't depend on the order of an object's fields. */
const canonical = (value: unknown) => JSON.stringify(value ?? null, (_key, v: unknown) =>
  (isObject(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const PARTS: Record<MeetingPart, (meeting: Session) => unknown> = {
  title: (m) => m.title,
  notes: (m) => m.notes,
  transcript: (m) => m.transcript,
  details: (m) => [m.pauses, m.calendar_event],
};

/** What in the backup's meeting isn't the same here. Both are cleaned up alike first, so what a newer version adds isn't a change. */
function differences(saved: Session, here: Session): MeetingPart[] {
  const local = readMeeting(here) ?? here;
  return (Object.keys(PARTS) as MeetingPart[]).filter((part) => canonical(PARTS[part](saved)) !== canonical(PARTS[part](local)));
}

/** The backup's meetings that are missing here, and those that differ. The rest are the same. */
function compareMeetings(saved: Session[], here: Session[]) {
  const local = new Map(here.map((meeting) => [meeting.id, meeting]));
  const missing: Session[] = [];
  const changed: Array<{ meeting: Session; differs: MeetingPart[] }> = [];
  for (const meeting of saved) {
    const mine = local.get(meeting.id);
    if (!mine) {
      missing.push(meeting);
      continue;
    }
    const differs = differences(meeting, mine);
    if (differs.length > 0) changed.push({ meeting, differs });
  }
  return { missing, changed };
}

/** A meeting here with the backup's contents. Its audio, Notion page and times stay as they are. */
function replaceContents(here: Session, saved: Session): Session {
  const { title, meeting_title, transcript, notes, pauses, calendar_event, status, last_error } = saved;
  return { ...here, title, meeting_title, transcript, notes, pauses, calendar_event, status, last_error };
}

/** Settings to put in a backup. Credentials only go in with `includeKeys`, which needs a password. */
function pickSettings(config: Config, credentialKeys: string[], includeKeys: boolean): SavedSettings {
  const secret = new Set(credentialKeys);
  const settings: Record<string, unknown> = {};
  const keys: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (secret.has(key)) {
      if (Array.isArray(value) ? value.length > 0 : !!value) keys[key] = value;
    } else if (!COMPUTER_SETTINGS.has(key)) {
      settings[key] = value;
    }
  }
  return includeKeys ? { settings, keys } : { settings };
}

function readSettings(value: unknown): SavedSettings {
  if (!isObject(value) || !isObject(value.settings)) throw new BackupError(DAMAGED);
  return isObject(value.keys) && Object.keys(value.keys).length > 0
    ? { settings: value.settings, keys: value.keys }
    : { settings: value.settings };
}

function sameType(value: unknown, current: unknown) {
  if (isObject(current)) return isObject(value) && Object.values(value).every((v) => typeof v === 'string');
  return typeof value === typeof current && !Array.isArray(value) && (typeof value !== 'number' || Number.isFinite(value));
}

/**
 * The settings restoring changes: ones this version knows, of the right type. Credentials only fill
 * in what is empty here; one the system has locked counts as taken.
 */
function planSettings(
  saved: SavedSettings,
  current: Config,
  credentialKeys: string[],
  isLocked: (key: string) => boolean,
): { settings: Record<string, unknown>; keys: Record<string, unknown> } {
  const now = current as unknown as Record<string, unknown>;
  const secret = new Set(credentialKeys);
  const settings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(saved.settings)) {
    if (Object.hasOwn(now, key) && !secret.has(key) && !COMPUTER_SETTINGS.has(key) && sameType(value, now[key])) settings[key] = value;
  }
  const keys: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(saved.keys ?? {})) {
    if (!secret.has(key) || isLocked(key)) continue;
    if (key === 'calendars') {
      const calendars = sanitizeSources(value);
      if (calendars.length > 0 && current.calendars.length === 0) keys[key] = calendars;
    } else if (typeof value === 'string' && value && !now[key]) {
      keys[key] = value;
    }
  }
  return { settings, keys };
}

/** 'MeetMind-backup-2026-12-23.zip', or .meetmind with a password. Local date. */
function backupFileName(encrypted: boolean, now = new Date()) {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return `MeetMind-backup-${day}.${encrypted ? 'meetmind' : 'zip'}`;
}

export type { Manifest, SavedSettings };
export { newManifest, readManifest, parseAudioName, readMeetings, compareMeetings, replaceContents, pickSettings, readSettings, planSettings, backupFileName };
