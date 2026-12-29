import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Session } from '../electron/shared';

const dir = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path, getAppPath: () => process.cwd(), isPackaged: false } }));
vi.mock('../electron/utils/logger', () => ({ default: { info() {}, warn() {}, error() {}, debug() {} } }));

let db: typeof import('../electron/db/sessions');
beforeAll(async () => {
  dir.path = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-db-'));
  db = await import('../electron/db/sessions');
  await db.initialize();
});
afterAll(() => {
  db.close();
  fs.rmSync(dir.path, { recursive: true, force: true });
});

const restored: Session = {
  id: 'old-1', title: 'Restored', meeting_title: 'Weekly', meeting_url: null, meeting_platform: 'meet', started_at: '2026-11-01T10:00:00.000Z',
  ended_at: '2026-11-01T10:30:00.000Z', duration_seconds: 1500, audio_path: '/x/old-1.wav', transcript: [{ speaker: 'A', text: 'Hi', start: 0, end: 1 }],
  notes: { title: 'Restored' } as Session['notes'], notion_page_url: null, status: 'complete', last_error: null, audio_deleted_at: null,
  source: null, calendar_event: null, pauses: [{ at: 4, seconds: 60 }],
};

it('adds restored meetings whole and keeps the ones here', () => {
  db.createSession({ id: 'mine', title: 'Mine' } as Parameters<typeof db.createSession>[0]);
  db.importSessions([restored, { ...restored, id: 'mine', title: 'From the backup' }]);
  expect(db.getSession('old-1')).toEqual(restored);
  expect(db.getSession('mine')?.title).toBe('Mine');
});

it('replaces a meeting in place, and leaves out one that isn’t here', () => {
  db.importSessions([], [{ ...restored, title: 'Older version' }, { ...restored, id: 'gone' }]);
  expect(db.getSession('old-1')).toEqual({ ...restored, title: 'Older version' });
  expect(db.getSession('gone')).toBeNull();
});

it('changes nothing when the file can’t be written', () => {
  const other = new DatabaseSync(path.join(dir.path, 'meetmind.db'));
  other.exec('BEGIN EXCLUSIVE');
  try {
    expect(() => db.importSessions([{ ...restored, id: 'old-2' }], [{ ...restored, title: 'Never saved', notes: null }])).toThrow('locked');
  } finally {
    other.close();
  }
  expect(db.getSession('old-2')).toBeNull();
  expect(db.getSession('old-1')).toEqual({ ...restored, title: 'Older version' });
  expect(db.getSessionCount()).toBe(2);
});
