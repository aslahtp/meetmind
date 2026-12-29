// The one place that uses node:sqlite, the SQLite built into Electron's Node.js. Node calls it a
// release candidate, so a change in it should only ever need a change here.

import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';

export type SqlValue = SQLInputValue;
export type Row = Record<string, SQLOutputValue>;

export interface Database {
  get(sql: string, ...values: SqlValue[]): Row | null;
  all(sql: string, ...values: SqlValue[]): Row[];
  run(sql: string, ...values: SqlValue[]): void;
  /** All of `work` is saved, or none of it. `wait: false` fails at once when another program has the file. */
  transaction(work: () => void, options?: { wait?: boolean }): void;
  close(): void;
}

// How long a save waits for another program (antivirus, a sync tool) to let go of the file. It
// blocks the main process, so it is short.
const LOCK_WAIT_MS = 500;

/** Opens the file, creating it when there is none. */
export function openFile(file: string): Database {
  const sqlite: typeof import('node:sqlite') = require('node:sqlite');
  const db: DatabaseSync = new sqlite.DatabaseSync(file, { timeout: LOCK_WAIT_MS });
  try {
    // The classic journal, emptied after each save instead of deleted: creating and deleting a file
    // takes a third of the time of a save on Windows. WAL would be faster still, but keeps recent
    // changes in a second file, which older versions of MeetMind ignore, and doesn't work on network
    // drives. fullfsync makes macOS write through the drive's cache; elsewhere it does nothing.
    db.exec('PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON');
  } catch (err) {
    db.close();
    throw err;
  }
  return {
    get: (sql, ...values) => db.prepare(sql).get(...values) ?? null,
    all: (sql, ...values) => db.prepare(sql).all(...values),
    run: (sql, ...values) => { db.prepare(sql).run(...values); },
    transaction(work, { wait = true } = {}) {
      if (!wait) db.exec('PRAGMA busy_timeout = 0');
      try {
        db.exec('BEGIN');
        work();
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* SQLite already did, as it does when the disk is full */ }
        throw err;
      } finally {
        if (!wait) db.exec(`PRAGMA busy_timeout = ${LOCK_WAIT_MS}`);
      }
    },
    close() {
      try { db.exec('PRAGMA journal_mode = DELETE'); } catch { /* an empty journal stays, which is harmless */ }
      db.close();
    },
  };
}

// https://www.sqlite.org/rescode.html
const PERM = 3, BUSY = 5, LOCKED = 6, READONLY = 8, IOERR = 10, CORRUPT = 11, FULL = 13, CANTOPEN = 14, NOTADB = 26;

/** The primary result code of an SQLite error, or null for any other error. */
function resultCode(err: unknown): number | null {
  const code = err instanceof Error && 'errcode' in err ? err.errcode : null;
  return typeof code === 'number' ? code & 0xff : null;
}

/** The file's contents are wrong, as opposed to a file that can't be read right now. */
export function isDamage(err: unknown): boolean {
  const code = resultCode(err);
  return code === CORRUPT || code === NOTADB;
}

export type StorageFailure = 'full' | 'in-use' | 'no-access' | 'other';

/** Why the file could not be written, or null when the error isn't about the file. */
export function storageFailure(err: unknown): StorageFailure | null {
  switch (resultCode(err)) {
    case FULL: return 'full';
    case BUSY: case LOCKED: return 'in-use';
    case PERM: case READONLY: case CANTOPEN: return 'no-access';
    case IOERR: case CORRUPT: case NOTADB: return 'other';
    default: return null;
  }
}
