import path from 'path';
import fs from 'fs';
import { app } from 'electron';
import type initSqlJs from 'sql.js';
import type { NewSession, Notes, Session, SessionUpdate } from '../shared';
import logger from '../utils/logger';
import { writeFileAtomic } from '../utils/atomic-file';
import { errorMessage } from '../utils/errors';
import { sanitizePauses } from '../services/transcript-pauses';
import { sanitizeCalendarEvent } from '../calendar/event-context';
import { sanitizeNotes, sanitizeTranscript } from '../services/notes-sanitize';
import { openDatabase } from './open-database';

type SqlDatabase = initSqlJs.Database;
type SqlValue = initSqlJs.SqlValue;

let db: SqlDatabase | null = null;

function getDbPath() {
  const userData = app.getPath('userData');
  return path.join(userData, 'meetmind.db');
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

/** Returns the error when the file could not be written; the change is then only in memory. */
function persist(): Error | null {
  if (!db) return null;
  let failure: Error | null = null;
  revision += 1;
  try {
    writeFileAtomic(getDbPath(), db.export());
  } catch (err) {
    failure = err instanceof Error ? err : new Error(errorMessage(err));
    logger.error('Failed to persist database', { error: errorMessage(err) });
  }
  for (const listener of changeListeners) {
    try {
      listener(revision);
    } catch (err) {
      logger.warn('Database change listener failed', { error: errorMessage(err) });
    }
  }
  return failure;
}

/** Why the meetings file couldn't be used at startup. */
interface DatabaseProblem {
  reason: 'missing' | 'empty' | 'damaged';
  /** Where the unusable file was moved to; null when there was none. */
  setAside: string | null;
}

/**
 * Reads the database file, or null when there is none. An unusable one is moved aside, never
 * deleted. Throws when the file exists but can't be read, which says nothing about its contents.
 */
function readDatabase(SQL: initSqlJs.SqlJsStatic, dbPath: string): { database: SqlDatabase | null; problem: DatabaseProblem | null } {
  if (!fs.existsSync(dbPath)) return { database: null, problem: { reason: 'missing', setAside: null } };
  const opened = openDatabase(SQL, fs.readFileSync(dbPath));
  if ('database' in opened) return { database: opened.database, problem: null };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const setAside = path.join(path.dirname(dbPath), `meetmind-damaged-${stamp}.db`);
  fs.renameSync(dbPath, setAside);
  logger.error('The meetings database is unusable and was set aside', { reason: opened.damage, detail: opened.detail, setAside });
  return { database: null, problem: { reason: opened.damage, setAside } };
}

/**
 * Opens the database, creating it when there is none. When the file is missing or unusable,
 * `recover` is asked for the meetings to start with; nothing is written before it answers, so a
 * crash in between asks again next time. Resolves to the problem, or null when all was well.
 */
async function initialize({ recover }: { recover?: (problem: DatabaseProblem) => Promise<Session[]> } = {}): Promise<DatabaseProblem | null> {
  const initSql: typeof initSqlJs = require('sql.js');
  const SQL = await initSql();
  const dbPath = getDbPath();

  logger.info('Initializing SQLite database', { dbPath });

  const { database: existing, problem } = readDatabase(SQL, dbPath);
  const database = existing ?? new SQL.Database();
  const recovered = problem && recover ? await recover(problem) : [];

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
  const cols = database.exec('PRAGMA table_info(sessions)')[0]?.values.map((r) => r[1]) || [];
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
  for (const session of recovered) putRow(database, toRow(session));
  db = database;
  persist();

  logger.info('Database initialized', { recovered: recovered.length });
  return problem;
}

function ensureDb() {
  if (!db) throw new Error('Database not initialized. Call initialize() first.');
  return db;
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

function createSession(session: NewSession) {
  const d = ensureDb();
  d.run(
    `INSERT INTO sessions (id, title, meeting_title, meeting_url, meeting_platform, started_at, audio_path, status, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      session.id,
      session.title         || 'Untitled Meeting',
      session.meeting_title || null,
      session.meeting_url   || null,
      session.meeting_platform || null,
      session.started_at  || new Date().toISOString(),
      session.audio_path  || null,
      session.status      || 'recording',
      session.source      || null,
    ]
  );
  persist();
  return getSession(session.id);
}

function updateSession(id: string, updates: SessionUpdate) {
  const d = ensureDb();
  const allowed = ['title', 'meeting_title', 'meeting_url', 'started_at', 'ended_at', 'duration_seconds', 'audio_path', 'transcript', 'notes', 'notion_page_url', 'status', 'last_error', 'audio_deleted_at', 'calendar_event', 'pauses'];
  const keys = Object.keys(updates).filter((k) => allowed.includes(k));
  if (keys.length === 0) return;

  const setClause = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => (updates as Record<string, SqlValue>)[k]);
  values.push(id);
  d.run(`UPDATE sessions SET ${setClause} WHERE id = ?`, values);
  persist();
}

type Row = Record<string, SqlValue>;

function toRow(s: Session): Row {
  const json = (value: unknown) => (value == null ? null : JSON.stringify(value));
  return {
    id: s.id, title: s.title, meeting_title: s.meeting_title, meeting_url: s.meeting_url, meeting_platform: s.meeting_platform,
    started_at: s.started_at, ended_at: s.ended_at, duration_seconds: s.duration_seconds, audio_path: s.audio_path,
    transcript: json(s.transcript), notes: json(s.notes), notion_page_url: s.notion_page_url, status: s.status,
    last_error: s.last_error, audio_deleted_at: s.audio_deleted_at, source: s.source,
    calendar_event: json(s.calendar_event), pauses: s.pauses.length ? json(s.pauses) : null,
  };
}

/** Writes a whole meeting, in the place of the one with its id if there is one. */
function putRow(d: SqlDatabase, row: Row) {
  const columns = Object.keys(row);
  d.run(`INSERT OR REPLACE INTO sessions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row));
}

/** Every column as it is stored, or null when there is no such meeting. */
function rawRow(d: SqlDatabase, id: string): Row | null {
  const stmt = d.prepare('SELECT * FROM sessions WHERE id = ?');
  stmt.bind([id]);
  const row = stmt.step() ? stmt.getAsObject() as Row : null;
  stmt.free();
  return row;
}

/**
 * Adds restored meetings and replaces others in one step. One to add that is already here, or to
 * replace that isn't, is left out. Throws, with nothing changed, when they can't be saved.
 */
function importSessions(added: Session[], replaced: Session[] = []) {
  const d = ensureDb();
  const changes = [
    ...added.map((session) => ({ session, before: rawRow(d, session.id) })).filter(({ before }) => !before),
    ...replaced.map((session) => ({ session, before: rawRow(d, session.id) })).filter(({ before }) => before),
  ];
  d.run('BEGIN');
  try {
    // Columns a backup doesn't know, such as created_at, keep their value.
    for (const { session, before } of changes) putRow(d, { ...before, ...toRow(session) });
    d.run('COMMIT');
  } catch (err) {
    d.run('ROLLBACK');
    throw err;
  }
  // The file is replaced whole or not at all, so only memory has to be put back.
  const failure = persist();
  if (!failure) return;
  for (const { session, before } of changes) {
    if (before) putRow(d, before);
    else d.run('DELETE FROM sessions WHERE id = ?', [session.id]);
  }
  persist();
  throw failure;
}

function getSession(id: string): Session | null {
  const d = ensureDb();
  const stmt = d.prepare('SELECT * FROM sessions WHERE id = ?');
  stmt.bind([id]);
  if (!stmt.step()) {
    stmt.free();
    return null;
  }
  const row = stmt.getAsObject();
  stmt.free();
  return deserializeSession(row);
}

function listSessions({ limit = null, offset = 0 }: { limit?: number | null; offset?: number } = {}): Session[] {
  const d = ensureDb();
  let stmt: initSqlJs.Statement;
  if (limit !== null) {
    stmt = d.prepare('SELECT * FROM sessions ORDER BY started_at DESC LIMIT ? OFFSET ?');
    stmt.bind([limit, offset]);
  } else {
    stmt = d.prepare('SELECT * FROM sessions ORDER BY started_at DESC');
    stmt.bind([]);
  }
  const rows: initSqlJs.ParamsObject[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows.map((row) => deserializeSession(row));
}

function deleteSession(id: string) {
  const d = ensureDb();
  d.run('DELETE FROM sessions WHERE id = ?', [id]);
  persist();
}

function getSessionCount() {
  const d = ensureDb();
  const stmt = d.prepare('SELECT COUNT(*) as count FROM sessions');
  stmt.step();
  const count = stmt.get()[0] as number;
  stmt.free();
  return count;
}

function getRecentSessions(limit = 5) {
  return listSessions({ limit });
}

/**
 * Mark sessions stuck in 'recording' (e.g. app crashed or stop failed) as 'error'
 * if they started more than 2 hours ago.
 */
function markStaleRecordingSessionsAsError() {
  const d = ensureDb();
  const cutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  d.run(`UPDATE sessions SET status = 'error' WHERE status = 'recording' AND started_at < ?`, [cutoff]);
  persist();
}

// ── Deserialization ───────────────────────────────────────────────────────────

function deserializeSession(row: initSqlJs.ParamsObject): Session;
function deserializeSession(row: null | undefined): null;
function deserializeSession(row: initSqlJs.ParamsObject | null | undefined): Session | null {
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

function safeJsonParse<T>(value: SqlValue | undefined, fallback: T): T {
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
