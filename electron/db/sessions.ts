import path from 'path';
import fs from 'fs';
import { app } from 'electron';
import type { NewSession, Notes, SaveProblem, Session, SessionUpdate } from '../shared';
import logger from '../utils/logger';
import { renameWithRetries } from '../utils/atomic-file';
import { errorMessage } from '../utils/errors';
import { sanitizePauses } from '../services/transcript-pauses';
import { sanitizeCalendarEvent } from '../calendar/event-context';
import { sanitizeNotes, sanitizeTranscript } from '../services/notes-sanitize';
import { openDatabase } from './open-database';
import { openFile, storageFailure, type Database, type Row, type SqlValue } from './sqlite';

let db: Database | null = null;

/** The meetings file itself: SQLite keeps its journal next to that, not next to a link to it. */
function getDbPath() {
  const file = path.join(app.getPath('userData'), 'meetmind.db');
  try {
    return fs.realpathSync(file);
  } catch {
    return file;   // a new one
  }
}

// Bumped on every write, so the renderer can skip re-reading every session when nothing changed.
let revision = 0;

function getRevision() {
  return revision;
}

// Called after every write with the new revision; main.ts tells the renderer (sessions:changed),
// so every screen shows a status change the moment it is saved.
const changeListeners = new Set<(revision: number) => void>();

function onChange(listener: (revision: number) => void) {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function changed() {
  revision += 1;
  for (const listener of changeListeners) {
    try {
      listener(revision);
    } catch (err) {
      logger.warn('Database change listener failed', { error: errorMessage(err) });
    }
  }
}

// ── Saving ────────────────────────────────────────────────────────────────────
//
// Every change is written at once. When the file can't be written (a full disk, another program
// holding it), the change waits in `unsaved`, which every read takes into account, and is tried
// again before the next change, every RETRY_MS and on quit.

type Change = { kind: 'insert' | 'update'; values: Record<string, SqlValue> } | { kind: 'delete' };

const RETRY_MS = 30_000;
const unsaved = new Map<string, Change>();
let problem: SaveProblem | null = null;
let retryTimer: ReturnType<typeof setInterval> | null = null;
const problemListeners = new Set<(problem: SaveProblem | null) => void>();

function getSaveProblem() {
  return problem;
}

/** Called when saving starts to fail, fails differently, or works again (null). */
function onSaveProblem(listener: (problem: SaveProblem | null) => void) {
  problemListeners.add(listener);
  return () => problemListeners.delete(listener);
}

function setProblem(next: SaveProblem | null) {
  if (next?.reason === problem?.reason) return;
  problem = next;
  if (retryTimer) clearInterval(retryTimer);
  retryTimer = next ? setInterval(retrySaving, RETRY_MS) : null;
  retryTimer?.unref();
  for (const listener of problemListeners) listener(next);
}

/** What is left to write for a meeting after one more change to it. */
function combine(before: Change | undefined, next: Change): Change {
  if (!before || next.kind !== 'update') return next;
  if (before.kind === 'delete') return before;
  return { kind: before.kind, values: { ...before.values, ...next.values } };
}

function apply(d: Database, id: string, change: Change) {
  if (change.kind === 'delete') {
    d.run('DELETE FROM sessions WHERE id = ?', id);
  } else if (change.kind === 'insert') {
    const columns = Object.keys(change.values);
    d.run(`INSERT INTO sessions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...Object.values(change.values));
  } else {
    d.run(`UPDATE sessions SET ${Object.keys(change.values).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...Object.values(change.values), id);
  }
}

/** Writes what is waiting. Returns the error when the file can't be written; it then keeps waiting. */
function flush({ wait = true } = {}): unknown {
  const d = ensureDb();
  if (unsaved.size === 0) return null;
  try {
    d.transaction(() => { for (const [id, change] of unsaved) apply(d, id, change); }, { wait });
  } catch (err) {
    const reason = storageFailure(err);
    if (!reason) throw err;   // a mistake in the change itself: write() takes it back
    if (problem?.reason !== reason) logger.error('A change could not be saved; trying again later', { reason, waiting: unsaved.size, error: errorMessage(err) });
    setProblem({ reason });
    return err;
  }
  if (problem) logger.info('Everything is saved again', { changes: unsaved.size });
  unsaved.clear();
  setProblem(null);
  return null;
}

/** Tries again to write what couldn't be saved. True when nothing is waiting any more. */
function retrySaving(): boolean {
  try {
    return flush() === null;
  } catch (err) {
    logger.error('Trying to save again failed', { error: errorMessage(err) });
    return false;
  }
}

function write(id: string, change: Change) {
  const before = unsaved.get(id);
  unsaved.set(id, combine(before, change));
  try {
    // Waiting for the file blocks the app, so once it is known to be in use, only retries wait.
    flush({ wait: problem?.reason !== 'in-use' });
  } catch (err) {
    if (before) unsaved.set(id, before);
    else unsaved.delete(id);
    throw err;
  }
  changed();
}

/** Why the meetings file couldn't be used at startup. */
interface DatabaseProblem {
  reason: 'missing' | 'empty' | 'damaged';
  /** Where the unusable file was moved to; null when there was none. */
  setAside: string | null;
}

/** Moves an unusable file, and a journal that belongs to it, out of the way. */
function setFileAside(file: string): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const setAside = path.join(path.dirname(file), `meetmind-damaged-${stamp}.db`);
  let moved = false;
  // The journal first: left next to a new meetings file, it would be applied to that one.
  for (const suffix of ['-journal', '']) {
    if (!fs.existsSync(file + suffix)) continue;
    if (suffix && fs.statSync(file + suffix).size === 0) {
      fs.rmSync(file + suffix);   // SQLite empties it after each save
      continue;
    }
    renameWithRetries(file + suffix, setAside + suffix);
    moved = suffix === '';
  }
  return moved ? setAside : null;
}

/**
 * Opens the database file, or null when there is none. An unusable one is moved aside, never
 * deleted. Throws when the file exists but can't be read, which says nothing about its contents.
 */
function readDatabase(file: string): { database: Database | null; problem: DatabaseProblem | null } {
  if (!fs.existsSync(file)) {
    setFileAside(file);
    return { database: null, problem: { reason: 'missing', setAside: null } };
  }
  const opened = openDatabase(file);
  if ('database' in opened) return { database: opened.database, problem: null };
  const setAside = setFileAside(file);
  logger.error('The meetings database is unusable and was set aside', { reason: opened.damage, detail: opened.detail, setAside });
  return { database: null, problem: { reason: opened.damage, setAside } };
}

/** A new file with these meetings, put in place only once it is complete. */
function createDatabase(file: string, meetings: Session[]): Database {
  const building = `${file}.new`;
  for (const leftover of [building, `${building}-journal`]) fs.rmSync(leftover, { force: true });
  const database = openFile(building);
  try {
    database.transaction(() => {
      createTables(database);
      for (const session of meetings) putRow(database, toRow(session));
    });
  } finally {
    database.close();
  }
  renameWithRetries(building, file);
  return openFile(file);
}

/**
 * Opens the database, creating it when there is none. When the file is missing or unusable,
 * `recover` is asked for the meetings to start with; nothing is written before it answers, so a
 * crash in between asks again next time. Resolves to the problem, or null when all was well.
 */
async function initialize({ recover }: { recover?: (problem: DatabaseProblem) => Promise<Session[]> } = {}): Promise<DatabaseProblem | null> {
  close();
  const file = getDbPath();
  logger.info('Initializing SQLite database', { dbPath: file });

  const { database: existing, problem: found } = readDatabase(file);
  const recovered = found && recover ? await recover(found) : [];
  if (existing) {
    try {
      existing.transaction(() => createTables(existing));
    } catch (err) {
      existing.close();
      throw err;
    }
  }
  db = existing ?? createDatabase(file, recovered);
  changed();

  logger.info('Database initialized', { recovered: recovered.length });
  return found;
}

/** Closes the file, after one more try to save what is waiting. */
function close() {
  if (!db) return;
  if (!retrySaving()) logger.error('Closed with changes that could not be saved', { waiting: unsaved.size });
  unsaved.clear();
  setProblem(null);
  db.close();
  db = null;
}

/** Creates what is missing in a file from an older version, or in a new one. */
function createTables(database: Database) {
  database.run(`
    CREATE TABLE IF NOT EXISTS sessions (
      id                TEXT PRIMARY KEY,
      title             TEXT NOT NULL DEFAULT 'Untitled Meeting',
      meeting_url       TEXT,
      started_at        DATETIME,
      ended_at          DATETIME,
      duration_seconds  INTEGER,
      audio_path        TEXT,
      transcript        TEXT,
      notes             TEXT,
      notion_page_url   TEXT,
      status            TEXT NOT NULL DEFAULT 'recording'
    )
  `);
  // Added in 4.0.0: why the last processing run failed (no migration system, so add if missing).
  const cols = database.all('PRAGMA table_info(sessions)').map((column) => column.name);
  if (!cols.includes('last_error')) database.run('ALTER TABLE sessions ADD COLUMN last_error TEXT');
  // Added in 4.10.0: the meeting's own title (detected tab, calendar, pasted title), kept over the LLM's.
  if (!cols.includes('meeting_title')) database.run('ALTER TABLE sessions ADD COLUMN meeting_title TEXT');
  // Added in 4.17.0: when Settings › Storage deleted the recording (the notes and transcript stay),
  // and where a meeting came from ('transcript' for a pasted transcript, otherwise NULL).
  if (!cols.includes('audio_deleted_at')) database.run('ALTER TABLE sessions ADD COLUMN audio_deleted_at TEXT');
  if (!cols.includes('source')) database.run('ALTER TABLE sessions ADD COLUMN source TEXT');
  // Added in 4.17.0: the platform meeting detection saw ('meet' | 'zoom' | 'teams'), for meetings
  // recorded from its prompt, which have no link to read it from.
  if (!cols.includes('meeting_platform')) database.run('ALTER TABLE sessions ADD COLUMN meeting_platform TEXT');
  // Added in 4.23.0: the calendar event the meeting was recorded in (MeetingCalendarEvent as JSON).
  if (!cols.includes('calendar_event')) database.run('ALTER TABLE sessions ADD COLUMN calendar_event TEXT');
  // Added in 4.25.0: where the recording was paused (RecordingPause[] as JSON).
  if (!cols.includes('pauses')) database.run('ALTER TABLE sessions ADD COLUMN pauses TEXT');
  database.run(`CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at DESC)`);
  database.run(`CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status)`);
}

function ensureDb() {
  if (!db) throw new Error('Database not initialized. Call initialize() first.');
  return db;
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

function createSession(session: NewSession) {
  write(session.id, {
    kind: 'insert',
    values: {
      id: session.id,
      title: session.title || 'Untitled Meeting',
      meeting_title: session.meeting_title || null,
      meeting_url: session.meeting_url || null,
      meeting_platform: session.meeting_platform || null,
      started_at: session.started_at || new Date().toISOString(),
      audio_path: session.audio_path || null,
      status: session.status || 'recording',
      source: session.source || null,
    },
  });
  return getSession(session.id);
}

const UPDATABLE = new Set(['title', 'meeting_title', 'meeting_url', 'started_at', 'ended_at', 'duration_seconds', 'audio_path', 'transcript', 'notes', 'notion_page_url', 'status', 'last_error', 'audio_deleted_at', 'calendar_event', 'pauses']);

function updateSession(id: string, updates: SessionUpdate) {
  const values = Object.fromEntries(Object.entries(updates).filter(([column]) => UPDATABLE.has(column))) as Record<string, SqlValue>;
  if (Object.keys(values).length > 0) write(id, { kind: 'update', values });
}

function toRow(s: Session): Record<string, SqlValue> {
  const json = (value: unknown) => (value == null ? null : JSON.stringify(value));
  return {
    id: s.id, title: s.title, meeting_title: s.meeting_title, meeting_url: s.meeting_url, meeting_platform: s.meeting_platform,
    started_at: s.started_at, ended_at: s.ended_at, duration_seconds: s.duration_seconds, audio_path: s.audio_path,
    transcript: json(s.transcript), notes: json(s.notes), notion_page_url: s.notion_page_url, status: s.status,
    last_error: s.last_error, audio_deleted_at: s.audio_deleted_at, source: s.source,
    calendar_event: json(s.calendar_event), pauses: s.pauses.length ? json(s.pauses) : null,
  };
}

/** The columns of a meeting that was just created, as the database fills them in. */
const NEW_ROW: Row = {
  id: '', title: 'Untitled Meeting', meeting_title: null, meeting_url: null, meeting_platform: null, started_at: null, ended_at: null,
  duration_seconds: null, audio_path: null, transcript: null, notes: null, notion_page_url: null, status: 'recording',
  last_error: null, audio_deleted_at: null, source: null, calendar_event: null, pauses: null,
};

/** Writes a whole meeting, in the place of the one with its id if there is one. */
function putRow(d: Database, row: Record<string, SqlValue>) {
  const columns = Object.keys(row);
  d.run(`INSERT OR REPLACE INTO sessions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...Object.values(row));
}

/** Every column as it is stored, or null when there is no such meeting. */
function savedRow(d: Database, id: string): Row | null {
  return d.get('SELECT * FROM sessions WHERE id = ?', id);
}

/**
 * Adds restored meetings and replaces others in one step. One to add that is already here, or to
 * replace that isn't, is left out. Throws, with nothing changed, when they can't be saved.
 */
function importSessions(added: Session[], replaced: Session[] = []) {
  const d = ensureDb();
  const failure = flush();
  if (failure) throw failure;
  d.transaction(() => {
    for (const session of added) if (!savedRow(d, session.id)) putRow(d, toRow(session));
    for (const session of replaced) {
      const before = savedRow(d, session.id);
      // Columns a backup doesn't know, such as created_at, keep their value.
      if (before) putRow(d, { ...before, ...toRow(session) });
    }
  });
  changed();
}

/** A saved row with the changes to it that are still waiting; null when there is no such meeting. */
function currentRow(saved: Row | null, change: Change | undefined): Row | null {
  if (!change) return saved;
  if (change.kind === 'delete') return null;
  const base = change.kind === 'insert' ? NEW_ROW : saved;
  return base && { ...base, ...change.values as Row };
}

function getSession(id: string): Session | null {
  return deserializeSession(currentRow(savedRow(ensureDb(), id), unsaved.get(id)));
}

function listRows(): Row[] {
  const rows = ensureDb().all('SELECT * FROM sessions ORDER BY started_at DESC');
  if (unsaved.size === 0) return rows;
  const savedIds = new Set(rows.map((row) => row.id));
  const inserted = [...unsaved].filter(([id]) => !savedIds.has(id)).map(([, change]) => currentRow(null, change));
  return [...rows.map((row) => currentRow(row, unsaved.get(String(row.id)))), ...inserted]
    .filter((row) => row !== null)
    .sort((a, b) => String(b.started_at ?? '').localeCompare(String(a.started_at ?? ''), 'en'));
}

function listSessions({ limit = null, offset = 0 }: { limit?: number | null; offset?: number } = {}): Session[] {
  if (limit === null) return listRows().map((row) => deserializeSession(row));
  const rows = unsaved.size > 0
    ? listRows().slice(offset, offset + limit)
    : ensureDb().all('SELECT * FROM sessions ORDER BY started_at DESC LIMIT ? OFFSET ?', limit, offset);
  return rows.map((row) => deserializeSession(row));
}

function deleteSession(id: string) {
  write(id, { kind: 'delete' });
}

function getSessionCount() {
  if (unsaved.size > 0) return listRows().length;
  return Number(ensureDb().get('SELECT COUNT(*) AS count FROM sessions')?.count);
}

function getRecentSessions(limit = 5) {
  return listSessions({ limit });
}

/**
 * Mark sessions stuck in 'recording' (e.g. app crashed or stop failed) as 'error'
 * if they started more than 2 hours ago.
 */
function markStaleRecordingSessionsAsError() {
  const cutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const stale = ensureDb().all(`SELECT id FROM sessions WHERE status = 'recording' AND started_at < ?`, cutoff);
  for (const { id } of stale) updateSession(String(id), { status: 'error' });
}

// ── Deserialization ───────────────────────────────────────────────────────────

function deserializeSession(row: Row): Session;
function deserializeSession(row: Row | null): Session | null;
function deserializeSession(row: Row | null): Session | null {
  if (!row) return null;
  // The columns are Session's fields (transcript, notes, calendar_event and pauses stored as JSON text).
  return {
    ...row,
    // Type-checked on the way out: a wrongly typed field in an old row must not break the UI.
    transcript: sanitizeStoredTranscript(safeJsonParse<unknown>(row.transcript, [])),
    notes:      sanitizeNotes(safeJsonParse<Notes | null>(row.notes, null)),
    calendar_event: sanitizeCalendarEvent(safeJsonParse<unknown>(row.calendar_event, null)),
    pauses:     sanitizePauses(safeJsonParse<unknown>(row.pauses, null)),
  } as unknown as Session;
}

function sanitizeStoredTranscript(transcript: unknown) {
  return Array.isArray(transcript) ? sanitizeTranscript(transcript) : transcript;
}

function safeJsonParse<T>(value: Row[string] | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

// ── Duration calculation ──────────────────────────────────────────────────────

function computeDuration(session: Pick<Session, 'started_at' | 'ended_at'>) {
  if (!session.started_at || !session.ended_at) return null;
  const start = new Date(session.started_at).getTime();
  const end   = new Date(session.ended_at).getTime();
  return Math.round((end - start) / 1000);
}

export type { DatabaseProblem };
export {
  initialize,
  close,
  retrySaving,
  getSaveProblem,
  onSaveProblem,
  createSession,
  importSessions,
  updateSession,
  getSession,
  listSessions,
  deleteSession,
  getSessionCount,
  getRecentSessions,
  markStaleRecordingSessionsAsError,
  getRevision,
  onChange,
  computeDuration,
};
