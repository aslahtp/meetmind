import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { recoverMeetings } from '../electron/db/recovery';
import type { AutoBackup, Session } from '../electron/shared';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-recover-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const damaged = { reason: 'damaged' as const, setAside: '/data/meetmind-damaged-x.db' };
const meeting = (id: string, more: Partial<Session> = {}) => ({ id, title: id, audio_path: null, audio_deleted_at: null, ...more }) as Session;

function deps(backups: Record<string, Session[] | Error>) {
  return {
    backups: {
      list: async () => Object.keys(backups).sort().reverse().map((id) => ({ id, createdAt: `2026-12-0${id}T09:00:00.000Z`, meetings: 1, kind: 'auto' }) as AutoBackup),
      file: (id: string) => id,
    },
    openBackup: async (id: string) => {
      const meetings = backups[id];
      if (meetings instanceof Error) throw meetings;
      return { meetings, close: async () => {} };
    },
    recordingsDir: dir,
    logger: { info() {}, warn() {} },
  };
}

it('uses the newest backup that opens and adds back recordings without a meeting', async () => {
  for (const [name, data] of [['a.wav', 'sound'], ['lost.wav', 'sound'], ['cut.webm', 'sound'], ['empty.wav', ''], ['notes.txt', 'x'], ['bad name.wav', 'x']]) {
    fs.writeFileSync(path.join(dir, name), data);
  }
  const { meetings, notice } = await recoverMeetings(damaged, deps({
    8: new Error('damaged too'),
    7: [meeting('a', { audio_deleted_at: '2026-12-01T00:00:00.000Z' }), meeting('b')],
    6: [meeting('old')],
  }));
  expect(notice).toEqual({ reason: 'damaged', backupFrom: '2026-12-07T09:00:00.000Z', meetings: 2, recordings: 2, setAside: 'meetmind-damaged-x.db' });
  expect(meetings.find((m) => m.id === 'a')).toMatchObject({ audio_path: path.join(dir, 'a.wav'), audio_deleted_at: null });
  expect(meetings.find((m) => m.id === 'b')).toMatchObject({ audio_path: null });
  expect(meetings.find((m) => m.id === 'lost')).toMatchObject({ status: 'recorded', audio_path: path.join(dir, 'lost.wav'), title: 'Recovered recording' });
  expect(meetings.find((m) => m.id === 'cut')).toMatchObject({ status: 'recording', audio_path: null });
  expect(meetings).toHaveLength(4);
});

it('says so when there is no backup, and says nothing on a first run', async () => {
  expect(await recoverMeetings(damaged, deps({}))).toMatchObject({ meetings: [], notice: { backupFrom: null, meetings: 0, recordings: 0 } });
  const firstRun = { reason: 'missing' as const, setAside: null };
  expect(await recoverMeetings(firstRun, deps({}))).toEqual({ meetings: [], notice: null });
  expect(await recoverMeetings(firstRun, { ...deps({}), recordingsDir: path.join(dir, 'none') })).toEqual({ meetings: [], notice: null });
  expect(await recoverMeetings(firstRun, deps({ 5: [meeting('a')] }))).toMatchObject({ notice: { reason: 'missing', meetings: 1 } });
});
