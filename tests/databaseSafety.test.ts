import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewSession, Session } from '../electron/shared';
import { openFile } from '../electron/db/sqlite';
import { writeFileAtomic } from '../electron/utils/atomic-file';

const dir = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => dir.path, getAppPath: () => process.cwd(), isPackaged: false } }));
vi.mock('../electron/utils/logger', () => ({ default: { info() {}, warn() {}, error() {}, debug() {} } }));

const failure = (code: string) => Object.assign(new Error(code), { code });

let current: typeof import('../electron/db/sessions') | null = null;

beforeEach(() => { dir.path = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-safe-')); });
afterEach(() => {
  vi.restoreAllMocks();
  current?.close();   // Windows can't delete an open file
  current = null;
  fs.rmSync(dir.path, { recursive: true, force: true });
});

describe('replacing a file', () => {
  const file = () => path.join(dir.path, 'data');

  it('leaves the old file when writing or swapping fails', () => {
    writeFileAtomic(file(), 'old');
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => { throw failure('ENOSPC'); });
    expect(() => writeFileAtomic(file(), 'new')).toThrow('ENOSPC');
    write.mockRestore();
    vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw failure('EPERM'); });
    expect(() => writeFileAtomic(file(), 'new')).toThrow('EPERM');
    expect(fs.readFileSync(file(), 'utf8')).toBe('old');
    expect(fs.readdirSync(dir.path)).toEqual(['data']);
  });

  it('waits for a file another program holds for a moment', () => {
    writeFileAtomic(file(), 'old');
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw failure('EBUSY'); }).mockImplementationOnce(() => { throw failure('EPERM'); });
    writeFileAtomic(file(), 'new');
    expect(rename).toHaveBeenCalledTimes(3);
    expect(fs.readFileSync(file(), 'utf8')).toBe('new');
  });

  it.skipIf(process.platform === 'win32')('writes through a symlink', () => {
    fs.writeFileSync(path.join(dir.path, 'real'), 'old');
    fs.symlinkSync(path.join(dir.path, 'real'), file());
    writeFileAtomic(file(), 'new');
    expect(fs.lstatSync(file()).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(dir.path, 'real'), 'utf8')).toBe('new');
  });
});

describe('the meetings file at startup', () => {
  const dbFile = () => path.join(dir.path, 'meetmind.db');
  /** Without the empty journal SQLite keeps while the file is open. */
  const names = () => fs.readdirSync(dir.path).filter((name) => name !== 'meetmind.db-journal' || fs.statSync(path.join(dir.path, name)).size > 0).sort();
  const text = 'We should look at the pricing page again. '.repeat(200);

  /** A new start of the app. */
  async function start(options?: Parameters<typeof import('../electron/db/sessions').initialize>[0]) {
    current?.close();
    vi.resetModules();
    const db = current = await import('../electron/db/sessions');
    return { db, problem: await db.initialize(options) };
  }

  function removeFiles() {
    current?.close();   // Windows doesn't delete a file that is open
    for (const file of fs.readdirSync(dir.path)) fs.rmSync(path.join(dir.path, file));
  }

  async function withMeetings(count = 40) {
    const { db } = await start();
    db.createSession({ id: 'm0', title: 'Meeting 0' } as NewSession);
    db.updateSession('m0', { transcript: JSON.stringify([{ speaker: 'A', text, start: 0, end: 1 }]) });
    const first = db.getSession('m0') as Session;
    db.importSessions(Array.from({ length: count - 1 }, (_, i) => ({ ...first, id: `m${i + 1}`, title: `Meeting ${i + 1}` })));
    db.close();
    return fs.readFileSync(dbFile());
  }

  it('is used as it is when nothing is wrong', async () => {
    await withMeetings(3);
    expect(fs.readdirSync(dir.path)).toEqual(['meetmind.db']);   // nothing else is left after closing
    const recover = vi.fn();
    const { db, problem } = await start({ recover });
    expect(problem).toBeNull();
    expect(recover).not.toHaveBeenCalled();
    expect(db.getSessionCount()).toBe(3);
    expect(names()).toEqual(['meetmind.db']);
  });

  it('is set aside when it is damaged, and starts again from what is recovered', async () => {
    const good = await withMeetings();
    const half = good.length >> 1;
    const damaged: Array<[string, Buffer, string]> = [
      ['cut off', good.subarray(0, half), 'damaged'],
      ['half zeros', Buffer.from(good).fill(0, half), 'damaged'],
      ['all zeros', Buffer.alloc(good.length), 'damaged'],
      ['another kind of file', Buffer.from('not a database at all'), 'damaged'],
      ['empty', Buffer.alloc(0), 'empty'],
    ];
    const { db: source } = await start();
    const saved = source.getSession('m1') as Session;
    for (const [name, bytes, reason] of damaged) {
      removeFiles();
      fs.writeFileSync(dbFile(), bytes);
      const { db, problem } = await start({ recover: async () => [saved] });
      expect(problem?.reason, name).toBe(reason);
      expect(fs.readFileSync(problem?.setAside as string).equals(bytes), name).toBe(true);
      expect(db.listSessions(), name).toEqual([saved]);
      const again = await start({ recover: async () => { throw new Error('nothing to recover'); } });
      expect(again.problem, name).toBeNull();
      expect(again.db.listSessions(), name).toEqual([saved]);
    }
  });

  it('asks again next time when recovering was interrupted', async () => {
    fs.writeFileSync(dbFile(), 'junk');
    await expect(start({ recover: async () => { throw new Error('crash'); } })).rejects.toThrow('crash');
    expect(fs.existsSync(dbFile())).toBe(false);
    const { problem } = await start({ recover: async () => [] });
    expect(problem).toEqual({ reason: 'missing', setAside: null });
  });

  it('is left alone while another program has it locked', async () => {
    const good = await withMeetings(2);
    const other = openFile(dbFile());
    other.run('BEGIN EXCLUSIVE');
    await expect(start({ recover: async () => [] })).rejects.toThrow('locked');
    other.close();
    expect(names()).toEqual(['meetmind.db']);
    expect(fs.readFileSync(dbFile()).equals(good)).toBe(true);
    expect((await start()).db.getSessionCount()).toBe(2);
  });

  // An administrator can read every file, and Windows has no such permission bits.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left alone when MeetMind may not read it', async () => {
    await withMeetings(2);
    fs.chmodSync(dbFile(), 0);
    await expect(start({ recover: async () => [] })).rejects.toThrow();
    fs.chmodSync(dbFile(), 0o600);
    expect(names()).toEqual(['meetmind.db']);
    expect((await start()).db.getSessionCount()).toBe(2);
  });

  it('never gets the journal of a file that is gone or was set aside', async () => {
    const good = await withMeetings(2);
    for (const rest of [null, good.subarray(0, good.length >> 1)]) {
      removeFiles();
      if (rest) fs.writeFileSync(dbFile(), rest);
      fs.writeFileSync(`${dbFile()}-journal`, 'not a journal');
      await start();
      const { db, problem } = await start();
      expect(problem).toBeNull();
      expect(db.getSessionCount()).toBe(0);
      expect(names()).not.toContain('meetmind.db-journal');
      if (!rest) expect(names()).toEqual([expect.stringMatching(/^meetmind-damaged-.*-journal$/), 'meetmind.db']);
    }
  });

  it('puts back the last save when a crash left a journal behind', async () => {
    const good = await withMeetings(30);
    // What a crash halfway through a save leaves: the file partly changed, and the journal to undo it.
    const other = openFile(dbFile());
    other.run('PRAGMA cache_size = 1');
    other.run('BEGIN');
    other.run("UPDATE sessions SET title = 'Half saved', transcript = transcript || transcript");
    const crashed = ['', '-journal'].map((suffix) => fs.readFileSync(dbFile() + suffix));
    other.run('ROLLBACK');
    other.close();
    expect(crashed[0].equals(good)).toBe(false);
    current?.close();
    fs.writeFileSync(dbFile(), crashed[0]);
    fs.writeFileSync(`${dbFile()}-journal`, crashed[1]);
    const { db, problem } = await start();
    expect(problem).toBeNull();
    expect(db.listSessions().map((s) => s.title).filter((title) => !/^Meeting \d+$/.test(title))).toEqual([]);
    expect(db.getSessionCount()).toBe(30);
    expect(names()).toEqual(['meetmind.db']);
  });

  it.skipIf(process.platform === 'win32')('can be a link to a file elsewhere', async () => {
    await withMeetings(1);
    fs.mkdirSync(path.join(dir.path, 'elsewhere'));
    const real = path.join(dir.path, 'elsewhere', 'real.db');
    fs.renameSync(dbFile(), real);
    fs.symlinkSync(real, dbFile());
    const { db } = await start();
    db.updateSession('m0', { title: 'Changed' });
    fs.writeFileSync(real, '');
    await start({ recover: async () => [] });
    expect(fs.lstatSync(dbFile()).isSymbolicLink()).toBe(true);
    expect((await start()).db.getSessionCount()).toBe(0);
  });
});
