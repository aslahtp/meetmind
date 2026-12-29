import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewSession, SaveProblem, Session } from '../electron/shared';
import { describeSaveProblem } from '../renderer/lib/saveProblem';

const dir = vi.hoisted(() => ({ path: '' }));
const opened = vi.hoisted(() => ({ files: [] as Array<{ run(sql: string): void }> }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path, getAppPath: () => process.cwd(), isPackaged: false } }));
vi.mock('../electron/utils/logger', () => ({ default: { info() {}, warn() {}, error() {}, debug() {} } }));
vi.mock('../electron/db/sqlite', async (original) => {
  const real = await original<typeof import('../electron/db/sqlite')>();
  return { ...real, openFile: (file: string) => { const db = real.openFile(file); opened.files.push(db); return db; } };
});

let db: typeof import('../electron/db/sessions');
let reported: Array<SaveProblem | null>;
const file = () => path.join(dir.path, 'meetmind.db');

/** What another start of the app would find. */
function onDisk() {
  const other = new DatabaseSync(file());
  try {
    return other.prepare('SELECT id, title, status, transcript FROM sessions ORDER BY id').all().map((row) => ({ ...row }));
  } finally {
    other.close();
  }
}

beforeEach(async () => {
  dir.path = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-unsaved-'));
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  db = await import('../electron/db/sessions');
  await db.initialize();
  db.createSession({ id: 'a', title: 'A', started_at: '2026-11-01T10:00:00.000Z' } as NewSession);
  db.createSession({ id: 'b', title: 'B', started_at: '2026-11-03T10:00:00.000Z' } as NewSession);
  reported = [];
  db.onSaveProblem((problem) => reported.push(problem));
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
  fs.rmSync(dir.path, { recursive: true, force: true });
});

describe('while another program has the file locked', () => {
  let other: DatabaseSync;
  beforeEach(() => {
    other = new DatabaseSync(file());
    other.exec('BEGIN IMMEDIATE');   // it may still be read, as with most tools
  });

  it('keeps every kind of change, shows it, and saves it once the file is free', () => {
    const seen: number[] = [];
    db.onChange((revision) => seen.push(revision));
    db.updateSession('a', { title: 'A2' });
    const start = performance.now();
    db.updateSession('a', { status: 'complete' });
    db.deleteSession('b');
    db.updateSession('b', { title: 'Too late' });
    const created = db.createSession({ id: 'c', title: 'C', started_at: '2026-11-02T10:00:00.000Z' } as NewSession);
    db.updateSession('c', { transcript: JSON.stringify([{ speaker: 'S', text: 'Hi', start: 0, end: 1 }]) });
    expect(performance.now() - start, 'only the first change waits for the file').toBeLessThan(1500);

    expect(created).toMatchObject({ id: 'c', title: 'C', status: 'recording', notes: null, pauses: [], ended_at: null });
    const shown = db.listSessions();
    expect(shown.map((s) => [s.id, s.title, s.status])).toEqual([['c', 'C', 'recording'], ['a', 'A2', 'complete']]);
    expect(db.getSession('b')).toBeNull();
    expect(db.getSessionCount()).toBe(2);
    expect(db.listSessions({ limit: 1 }).map((s) => s.id)).toEqual(['c']);
    expect(seen).toHaveLength(6);
    expect(reported).toEqual([{ reason: 'in-use' }]);   // said once, not at every try
    expect(db.getSaveProblem()).toEqual({ reason: 'in-use' });
    expect(db.retrySaving()).toBe(false);

    other.exec('ROLLBACK');
    expect(onDisk().map((row) => row.title)).toEqual(['A', 'B']);
    vi.advanceTimersByTime(30_000);
    expect(reported).toEqual([{ reason: 'in-use' }, null]);
    expect(onDisk()).toMatchObject([{ id: 'a', title: 'A2', status: 'complete' }, { id: 'c', title: 'C' }]);
    expect(db.listSessions()).toEqual(shown);
    other.close();
  });

  it('saves on the next change, and on quit', () => {
    db.updateSession('a', { title: 'A2' });
    other.exec('ROLLBACK');
    db.updateSession('b', { title: 'B2' });
    expect(onDisk().map((row) => row.title)).toEqual(['A2', 'B2']);
    other.exec('BEGIN IMMEDIATE');
    db.updateSession('a', { title: 'A3' });
    other.exec('ROLLBACK');
    db.close();
    expect(onDisk().map((row) => row.title)).toEqual(['A3', 'B2']);
    other.close();
  });

  it('refuses to restore a backup, without losing what is waiting', () => {
    db.updateSession('a', { title: 'A2' });
    expect(() => db.importSessions([{ ...(db.getSession('a') as Session), id: 'restored' }])).toThrow('locked');
    expect(db.listSessions().map((s) => s.title)).toEqual(['B', 'A2']);
    other.close();
  });
});

it('keeps a transcript that doesn’t fit on a full disk', () => {
  // SQLite answers a file that may not grow as it does a full disk.
  const app = opened.files.at(-1);
  const transcript = [{ speaker: 'S', text: 'word '.repeat(20_000), start: 0, end: 1 }];
  app?.run('PRAGMA max_page_count = 1');
  db.updateSession('a', { transcript: JSON.stringify(transcript) });
  expect(reported).toEqual([{ reason: 'full' }]);
  expect(db.getSession('a')?.transcript).toEqual(transcript);
  expect(onDisk()[0].transcript).toBeNull();
  app?.run('PRAGMA max_page_count = 1000000');
  expect(db.retrySaving()).toBe(true);
  expect(reported).toEqual([{ reason: 'full' }, null]);
  expect(JSON.parse(String(onDisk()[0].transcript))).toEqual(transcript);
});

it('says why and what to do', () => {
  for (const reason of ['full', 'in-use', 'no-access', 'other'] as const) {
    expect(describeSaveProblem({ reason })).toMatch(/^[A-Z].*MeetMind keeps trying, so don’t quit until this message is gone\.$/);
  }
});
