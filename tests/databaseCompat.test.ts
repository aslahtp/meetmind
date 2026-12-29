// The meetings file must stay readable in both directions: up to 4.27.0 it was written by sql.js
// (SQLite compiled to WebAssembly), which is a development dependency only for these tests.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NewSession, Session } from '../electron/shared';

const dir = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path, getAppPath: () => process.cwd(), isPackaged: false } }));
vi.mock('../electron/utils/logger', () => ({ default: { info() {}, warn() {}, error() {}, debug() {} } }));

let db: typeof import('../electron/db/sessions');
const file = () => path.join(dir.path, 'meetmind.db');

beforeEach(async () => {
  dir.path = fs.mkdtempSync(path.join(os.tmpdir(), 'mm compat മീറ്റിംഗ് é-'));   // as in a user's own name
  vi.resetModules();
  db = await import('../electron/db/sessions');
});
afterEach(() => {
  db.close();
  fs.rmSync(dir.path, { recursive: true, force: true });
});

const TEXT = 'നമുക്ക് pricing page നോക്കാം. हम कल फिर मिलेंगे। سنراجع الخطة غدًا. 👩‍💻🎉 “quotes”';
const SPOKEN = `${TEXT} \u0000 end`;   // JSON escapes it; as plain text the column would end there
const FIRST_COLUMNS = `id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT 'Untitled Meeting', meeting_url TEXT, started_at DATETIME, ended_at DATETIME,
  duration_seconds INTEGER, audio_path TEXT, transcript TEXT, notes TEXT, notion_page_url TEXT, status TEXT NOT NULL DEFAULT 'recording'`;
const LATER_COLUMNS = ', last_error TEXT, meeting_title TEXT, audio_deleted_at TEXT, source TEXT, meeting_platform TEXT, calendar_event TEXT, pauses TEXT';

const row = {
  id: 'a', title: TEXT, meeting_url: 'https://meet.google.com/abc-defg-hij', started_at: '2026-11-01T10:00:00.000Z', ended_at: '2026-11-01T10:30:00.000Z',
  duration_seconds: 1799.5, audio_path: 'C:\\Users\\Zoë\\a.wav', transcript: JSON.stringify([{ speaker: 'അനിൽ', text: SPOKEN.repeat(3000), start: 0, end: 1.25 }]),
  notes: JSON.stringify({ title: TEXT, summary: TEXT }), notion_page_url: null, status: 'complete',
};
const later = {
  last_error: null, meeting_title: 'Weekly', audio_deleted_at: null, source: null, meeting_platform: 'meet', calendar_event: null,
  pauses: JSON.stringify([{ at: 4, seconds: 60 }]),
};

async function writeWithSqlJs(columns: string, row: Record<string, string | number | null>) {
  const old = new (await initSqlJs()).Database();
  old.run(`CREATE TABLE sessions (${columns})`);
  old.run(`INSERT INTO sessions (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  fs.writeFileSync(file(), old.export());
}

it('opens a file written by 4.27.0 with every field as it was', async () => {
  await writeWithSqlJs(FIRST_COLUMNS + LATER_COLUMNS, { ...row, ...later });
  const recover = vi.fn();
  expect(await db.initialize({ recover })).toBeNull();
  expect(recover).not.toHaveBeenCalled();
  expect(db.getSession('a')).toMatchObject({
    ...row, ...later, transcript: JSON.parse(row.transcript), pauses: JSON.parse(later.pauses), notes: { title: TEXT, summary: TEXT },
  });
});

it('adds the columns a much older file lacks', async () => {
  await writeWithSqlJs(FIRST_COLUMNS, row);
  await db.initialize();
  expect(db.getSession('a')).toMatchObject({ title: TEXT, meeting_title: null, meeting_platform: null, pauses: [] });
  db.updateSession('a', { meeting_title: 'Weekly' });
  expect(db.getSession('a')?.meeting_title).toBe('Weekly');
});

it('writes a file 4.27.0 can open', async () => {
  await db.initialize();
  db.createSession({ id: 'a', title: TEXT, started_at: row.started_at } as NewSession);
  db.updateSession('a', { transcript: row.transcript, duration_seconds: 1799.5, status: 'complete' });
  db.close();
  expect(fs.readdirSync(dir.path)).toEqual(['meetmind.db']);   // no second file an older version would ignore
  const old = new (await initSqlJs()).Database(fs.readFileSync(file()));
  expect(old.exec('PRAGMA quick_check')[0].values).toEqual([['ok']]);
  expect(old.exec('SELECT title, transcript, duration_seconds, status, notes FROM sessions')[0].values).toEqual([[TEXT, row.transcript, 1799.5, 'complete', null]]);
});

it('rejects a mistake in a change without holding up later ones', async () => {
  await db.initialize();
  db.createSession({ id: 'a' } as NewSession);
  expect(() => db.createSession({ id: 'a' } as NewSession)).toThrow('UNIQUE');
  expect(() => db.updateSession('a', { title: undefined } as unknown as Partial<Session> as never)).toThrow();
  db.updateSession('a', { title: 'Fine' });
  db.updateSession('gone', { title: 'Nobody' });
  expect(db.listSessions().map((s) => s.title)).toEqual(['Fine']);
  expect(db.getSaveProblem()).toBeNull();
});
