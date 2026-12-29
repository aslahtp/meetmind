import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutoBackup } from '../electron/services/auto-backup';
import { autoBackupName, computerFolderName, expired, isDue, isLeftover, newestFirst, normalizeFrequency, normalizeKeepDays, parseAutoBackupName } from '../electron/services/auto-backup-rules';
import { createBackupService } from '../electron/services/backup';
import { createBackupJobs } from '../electron/services/backup-jobs';
import type { AutoBackupKind, Config, Session } from '../electron/shared';

const day = (n: number, hour = 10, minute = 0) => new Date(2026, 0, n, hour, minute);   // n may pass the month's end
const name = (date: Date, kind: AutoBackupKind = 'auto') => autoBackupName(kind, 3, false, date);

describe('automatic backup rules', () => {
  it('names files so the list can be read from them', () => {
    const made = autoBackupName('restore', 42, false, new Date('2026-12-28T09:05:03.400Z'));
    expect(made).toBe('MeetMind-auto-20261228T090503Z-42-restore.zip');
    expect(parseAutoBackupName(made)).toEqual({ id: made, createdAt: '2026-12-28T09:05:03.000Z', meetings: 42, kind: 'restore' });
    for (const other of ['MeetMind-backup-2026-12-28.zip', 'photo.jpg', `${made}.partial`, `../${made}`, 'MeetMind-auto-20269928T090503Z-1-auto.zip', 'state.json']) {
      expect(parseAutoBackupName(other), other).toBeNull();
    }
    expect(isLeftover(`${made}.partial`)).toBe(true);
    expect(isLeftover('thesis.partial')).toBe(false);
  });

  it('is due by calendar day, not by hours', () => {
    const due = (frequency: 'meeting' | 'daily' | 'weekly' | 'off', last: Date | null, now: Date, meetingFinished = false) =>
      isDue({ frequency, last: last?.toISOString() ?? null, now, meetingFinished });
    expect(due('daily', day(5, 23, 50), day(6, 0, 10))).toBe(true);
    expect(due('daily', day(5, 0, 10), day(5, 23, 50), true)).toBe(false);
    expect(due('weekly', day(5), day(11, 23))).toBe(false);
    expect(due('weekly', day(5, 23), day(12, 1))).toBe(true);
    expect(due('meeting', day(5), day(5, 11))).toBe(false);
    expect(due('meeting', day(5), day(5, 11), true)).toBe(true);
    expect(due('meeting', day(5), day(6))).toBe(true);
    expect(due('daily', null, day(5))).toBe(true);
    expect(due('off', null, day(5), true)).toBe(false);
    expect(due('daily', day(9), day(5)), 'a clock that was ahead').toBe(true);
  });

  it('settles at one a day for a week, then one a week, over a year of daily backups', () => {
    let files: string[] = [];
    for (let n = 1; n <= 400; n++) {
      files.push(name(day(n, 9)));
      const gone = new Set(expired(files, { now: day(n, 9, 1), keepDays: 90, keepNewest: true }));
      files = files.filter((file) => !gone.has(file));
      const ages = files.map((file) => Math.round((day(n, 9).getTime() - Date.parse(parseAutoBackupName(file)?.createdAt ?? '')) / 86_400_000)).sort((a, b) => a - b);
      expect(ages.slice(0, 8), `day ${n}`).toEqual(Array.from({ length: Math.min(8, n) }, (_, age) => age));
      expect(Math.max(...ages)).toBeLessThanOrEqual(90);
      if (n > 100) {
        expect(files.length).toBeLessThanOrEqual(21);
        const older = ages.slice(7);
        for (let i = 1; i < older.length; i++) expect(older[i] - older[i - 1]).toBeLessThanOrEqual(7);
        expect(Math.max(...ages)).toBeGreaterThan(82);
      }
    }
  });

  it('keeps ten of today’s, and the way back from a restore for a week', () => {
    const today = Array.from({ length: 14 }, (_, i) => name(day(20, 8, i)));
    expect(expired(today, { now: day(20), keepDays: 30, keepNewest: true }).sort()).toEqual(today.slice(0, 4));
    const undo = name(day(20, 7), 'restore');
    const files = [undo, name(day(20, 9))];
    expect(expired(files, { now: day(27), keepDays: 30, keepNewest: true })).toEqual([]);
    expect(expired(files, { now: day(28), keepDays: 30, keepNewest: true })).toEqual([undo]);
  });

  it('keeps the newest however old, unless told not to, and never lists other files', () => {
    const files = [name(day(1)), name(day(2)), 'holiday.jpg'];
    expect(expired(files, { now: day(300), keepDays: 30, keepNewest: true })).toEqual([files[0]]);
    expect(expired(files, { now: day(300), keepDays: 30, keepNewest: false }).sort()).toEqual([files[0], files[1]]);
  });

  it('falls back to safe settings and safe folder names', () => {
    expect([normalizeFrequency('hourly'), normalizeFrequency('off'), normalizeKeepDays(1), normalizeKeepDays(365)]).toEqual(['daily', 'off', 30, 365]);
    expect(computerFolderName('Anu’s-MacBook.local', 'ab12')).toBe('MeetMind backups Anu-s-MacBook ab12');
    expect(computerFolderName('../../', 'ab12')).toBe('MeetMind backups computer ab12');
  });
});

describe('automatic backups', () => {
  let root: string;
  let now: Date;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-auto-')); now = day(5); });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const CREDENTIALS = ['geminiApiKey'];
  const meeting = (id: string) => ({
    id, title: `Meeting ${id}`, started_at: '2026-01-01T10:00:00.000Z', transcript: [], notes: null, status: 'complete', pauses: [],
  }) as unknown as Session;

  function computer(label: string, more: { meetings?: Session[]; folder?: string; password?: string; hostname?: string } = {}) {
    const dir = path.join(root, label, 'backups');
    const data = {
      dir,
      meetings: more.meetings ?? [meeting('a')],
      revision: 1,
      version: '4.27.0',
      password: { password: more.password ?? '', locked: false },
      blocked: null as string | null,
      config: { theme: 'light', autoBackup: 'daily', autoBackupKeepDays: 30, autoBackupFolder: more.folder ?? '', geminiApiKey: 'SECRET-gemini', calendars: [] } as Record<string, unknown>,
      warnAboutFolder: vi.fn(),
      deleteSafetyCopy: vi.fn(),
    };
    const backups = createBackupService({
      getRecordingsDir: () => path.join(root, label),
      appVersion: '4.27.0',
      db: { listSessions: () => data.meetings, importSessions: () => {} },
      config: { get: () => data.config as unknown as Config, credentialKeys: CREDENTIALS, isCredentialLocked: () => false, apply: () => {} },
      logger: { info() {}, warn() {} },
    });
    /** The app starting. */
    const launch = () => createAutoBackup({
      dir, appVersion: data.version, hostname: more.hostname ?? label, service: backups,
      jobs: createBackupJobs({ blockedBy: () => data.blocked, sendProgress: () => {}, logger: { error() {} } }),
      db: { listSessions: () => data.meetings, getRevision: () => data.revision, getSessionCount: () => data.meetings.length },
      config: { get: () => data.config as unknown as Config, credentialKeys: CREDENTIALS, password: () => data.password },
      onChange: () => {}, warnAboutFolder: data.warnAboutFolder, deleteSafetyCopy: data.deleteSafetyCopy, logger: { info() {}, warn() {} }, now: () => now,
    });
    const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => file !== 'state.json').sort() : []);
    return Object.assign(data, {
      backups,
      service: launch(),
      restart() { this.service = launch(); },
      change() { data.revision += 1; data.meetings = [...data.meetings, meeting(`m${data.revision}`)]; },
      files,
      kinds: () => newestFirst(files()).map((backup) => backup.kind),
      copies: (folder: string) => fs.readdirSync(folder).flatMap((sub) => fs.readdirSync(path.join(folder, sub)).map((file) => path.join(folder, sub, file))),
    });
  }

  it('backs up once a day, only when something changed', async () => {
    const pc = computer('pc');
    await pc.service.check();
    await pc.service.check();
    expect(pc.kinds()).toEqual(['auto']);

    now = day(6);
    await pc.service.check();
    expect(pc.files(), 'nothing changed').toHaveLength(1);
    pc.change();
    await pc.service.check();
    expect(pc.kinds()).toEqual(['auto', 'auto']);
    pc.change();
    await pc.service.check();
    expect(pc.files(), 'already today').toHaveLength(2);
    now = day(7);
    pc.config.theme = 'dark';
    pc.restart();
    await pc.service.check();
    expect(pc.files(), 'a restart remembers').toHaveLength(3);
    now = day(8);
    pc.restart();
    await pc.service.check();
    expect(pc.files()).toHaveLength(3);
    expect((await pc.service.status()).backups[0]).toMatchObject({ meetings: 3, kind: 'auto' });
  });

  it('follows the schedule, waits while busy, and backs up after an update', async () => {
    const pc = computer('pc');
    await pc.service.check();
    pc.config.autoBackup = 'meeting';
    pc.change();
    now = day(5, 11);
    pc.blocked = 'Stop the recording first.';
    pc.service.meetingDone();
    await pc.service.check();
    expect(pc.files()).toHaveLength(1);
    pc.blocked = null;
    await pc.service.check();
    expect(pc.kinds()).toEqual(['auto', 'auto']);

    pc.config.autoBackup = 'off';
    now = day(9);
    pc.change();
    await pc.service.check();
    expect(pc.kinds(), 'nothing new').toEqual(['auto']);
    now = day(60);
    await pc.service.check();
    expect(pc.files(), 'off lets them expire').toEqual([]);

    pc.config.autoBackup = 'weekly';
    pc.version = '4.28.0';
    pc.restart();
    await pc.service.check();
    expect(pc.kinds()).toEqual(['update']);
  });

  it('makes nothing with no meetings, so an empty app never replaces good backups', async () => {
    const pc = computer('pc');
    await pc.service.check();
    pc.meetings = [];
    pc.revision += 1;
    now = day(8);
    await pc.service.check();
    await pc.service.beforeRestore(new AbortController().signal);
    expect(await pc.service.run()).toMatchObject({ success: false });
    expect(pc.kinds()).toEqual(['auto']);
  });

  it('never puts keys or the folder password in a readable backup', async () => {
    const folder = path.join(root, 'cloud');
    fs.mkdirSync(folder);
    const pc = computer('pc', { folder });
    await pc.service.run();
    for (const file of [path.join(pc.dir, pc.files()[0]), ...pc.copies(folder)]) {
      const archive = await pc.backups.open(file);
      expect(archive.meetings).toHaveLength(1);
      expect(JSON.stringify(archive.settings)).not.toMatch(/SECRET|autoBackup/);
      await archive.close();
    }
    pc.password = { password: 'folder password', locked: false };
    now = day(5, 12);
    await pc.service.folderChanged();
    const encrypted = pc.copies(folder).find((file) => file.endsWith('.meetmind')) as string;
    const archive = await pc.backups.open(encrypted, 'folder password');
    expect(archive.settings?.keys).toEqual({ geminiApiKey: 'SECRET-gemini' });
    expect(JSON.stringify(archive.settings)).not.toContain('folder password');
    await archive.close();
  });

  it('gives each computer its own place in a shared folder and leaves other files alone', async () => {
    const folder = path.join(root, 'cloud');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'thesis.docx'), 'mine');
    const [one, two] = [computer('one', { folder, hostname: 'laptop' }), computer('two', { folder, hostname: 'laptop' })];
    await one.service.check();
    await two.service.check();
    const places = fs.readdirSync(folder).filter((entry) => entry !== 'thesis.docx');
    expect(places).toHaveLength(2);
    const mine = path.join(folder, places[0]);
    fs.writeFileSync(path.join(mine, 'notes.txt'), 'mine');
    fs.writeFileSync(path.join(mine, 'MeetMind-backup-2025-01-01.zip'), 'saved by hand');
    fs.writeFileSync(path.join(mine, 'MeetMind-auto-20250101T000000Z-1-auto.zip.partial'), 'left by a crash');

    now = day(80);
    for (const pc of [one, two]) { pc.change(); await pc.service.check(); }
    for (const place of places) {
      expect(newestFirst(fs.readdirSync(path.join(folder, place))), 'the old copy expired').toHaveLength(1);
    }
    expect(await one.service.deleteAll()).toMatchObject({ success: true, folderFailed: false });
    expect(one.deleteSafetyCopy).toHaveBeenCalledOnce();
    await two.service.deleteAll();
    expect(one.files()).toEqual([]);
    expect(fs.readdirSync(mine).sort()).toEqual(['MeetMind-backup-2025-01-01.zip', 'notes.txt']);
    expect(fs.readFileSync(path.join(folder, 'thesis.docx'), 'utf8')).toBe('mine');
  });

  it('keeps backing up here while the folder is away, warns once after a week, and catches up', async () => {
    const folder = path.join(root, 'usb');
    const pc = computer('pc', { folder });
    for (let n = 5; n <= 14; n++) {
      now = day(n);
      pc.change();
      if (n === 9) pc.restart();
      await pc.service.check();
      expect(pc.warnAboutFolder).toHaveBeenCalledTimes(n >= 12 ? 1 : 0);
    }
    expect(fs.existsSync(folder), 'the missing folder is not made').toBe(false);
    expect(pc.files().length).toBeGreaterThan(7);
    expect((await pc.service.status()).folder).toMatchObject({ copiedAt: null, problem: expect.stringContaining('can’t be found') });
    expect((await pc.service.status()).problem).toBeNull();

    fs.mkdirSync(folder);
    await pc.service.check();
    expect(pc.copies(folder)).toHaveLength(1);
    expect((await pc.service.status()).folder).toMatchObject({ copiedAt: now.toISOString(), problem: null });
    await pc.service.check();
    expect(pc.copies(folder)).toHaveLength(1);
    expect(pc.files()).not.toContain('copy.tmp');
  });

  it('does not copy to the folder again at every check after a change', async () => {
    const folder = path.join(root, 'cloud');
    fs.mkdirSync(folder);
    const pc = computer('pc');
    await pc.service.check();
    now = day(5, 11);
    pc.change();
    pc.config.autoBackupFolder = folder;
    await pc.service.folderChanged();
    for (const hour of [12, 13, 14]) {
      now = day(5, hour);
      pc.change();
      await pc.service.check();
    }
    expect(pc.copies(folder)).toHaveLength(1);
    now = day(6);
    await pc.service.check();
    expect(pc.copies(folder)).toHaveLength(2);
  });

  it('still counts as backed up when an old backup can’t be deleted', async () => {
    const pc = computer('pc');
    await pc.service.check();
    // A folder in its place can't be removed as a file, like one another app holds open.
    fs.renameSync(path.join(pc.dir, pc.files()[0]), path.join(pc.dir, 'old'));
    fs.mkdirSync(path.join(pc.dir, 'MeetMind-auto-20250101T000000Z-1-auto.zip'));
    pc.change();
    expect(await pc.service.run()).toMatchObject({ success: true });
    await pc.service.beforeRestore(new AbortController().signal);
    expect((await pc.service.status()).problem).toBeNull();
  });

  it('waits for a locked password instead of copying without it', async () => {
    const folder = path.join(root, 'cloud');
    fs.mkdirSync(folder);
    const pc = computer('pc', { folder });
    pc.password = { password: '', locked: true };
    await pc.service.check();
    expect(fs.readdirSync(folder)).toEqual([]);
    expect((await pc.service.status()).folder).toMatchObject({ problem: expect.stringContaining('locked'), hasPassword: true });
    pc.password = { password: 'pw', locked: false };
    await pc.service.check();
    expect(pc.copies(folder)).toEqual([expect.stringMatching(/\.meetmind$/)]);
  });

  it('says why a backup failed, and tries again', async () => {
    const pc = computer('pc');
    fs.mkdirSync(path.dirname(pc.dir), { recursive: true });
    fs.writeFileSync(pc.dir, 'a file in the way');
    expect(await pc.service.run().catch((err: unknown) => err)).toMatchObject({ success: false });
    fs.rmSync(pc.dir);
    expect((await pc.service.status()).problem).toBeTruthy();
    await pc.service.check();
    expect((await pc.service.status()).problem).toBeNull();
    expect(pc.files()).toHaveLength(1);
  });
});
