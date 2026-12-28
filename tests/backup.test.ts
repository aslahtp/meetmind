import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import yazl from 'yazl';
import { createBackupService } from '../electron/services/backup';
import { backupFileName, compareMeetings, parseAudioName, pickSettings, planSettings, readManifest, readMeetings } from '../electron/services/backup-format';
import { CHUNK_BYTES } from '../electron/services/backup-crypto';
import type { Config, RestoreResult, Session } from '../electron/shared';

const CREDENTIALS = ['geminiApiKey', 'groqApiKey', 'notionToken', 'notionApiKey', 'calendars'];
const CALENDAR = { id: 'c1', type: 'ics', name: 'Work', enabled: true, reminders: true, url: 'https://calendar.test/secret-link.ics' };

const meeting = (id: string, more: Partial<Session> = {}): Session => ({
  id, title: `Meeting ${id}`, meeting_title: null, meeting_url: null, meeting_platform: null,
  started_at: '2026-12-01T10:00:00.000Z', ended_at: '2026-12-01T10:30:00.000Z', duration_seconds: 1800, audio_path: null,
  transcript: [{ speaker: 'Speaker A', text: 'Hello', start: 0, end: 2 }], notes: { title: `Meeting ${id}` } as Session['notes'],
  notion_page_url: null, status: 'complete', last_error: null, audio_deleted_at: null, source: null, calendar_event: null,
  pauses: [], ...more,
});

const settings = (more: Record<string, unknown> = {}) => ({
  theme: 'light', language: 'en-US', llmModels: { gemini: 'a' }, maxSpeakers: 6, autoLaunch: true, micDevice: 'My mic',
  recordingRetentionDays: 0, geminiApiKey: '', groqApiKey: '', notionToken: '', notionApiKey: '', calendars: [], ...more,
}) as unknown as Config;

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-backup-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

interface TestComputer {
  dir: string;
  meetings: Session[];
  config: Record<string, unknown>;
  importSessions: Mock<(added: Session[], replaced?: Session[]) => void>;
  apply: Mock<(updates: Record<string, unknown>) => void>;
  audio: (id: string, data: Buffer | string, ext?: string) => void;
  files: () => string[];
  service: ReturnType<typeof createBackupService>;
  restoreFrom: (file: string, password?: string, withSettings?: boolean, ids?: string[]) => Promise<RestoreResult>;
}

/** A computer with its own meetings, settings and recordings folder. */
function computer(name: string, meetings: Session[], config: Config = settings(), locked: string[] = []) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  const pc: TestComputer = {
    dir,
    meetings: [...meetings],
    config: { ...config } as unknown as Record<string, unknown>,
    importSessions: vi.fn((added: Session[], replaced: Session[] = []) => {
      pc.meetings = [...pc.meetings.map((m) => replaced.find((r) => r.id === m.id) ?? m), ...added];
    }),
    apply: vi.fn((updates: Record<string, unknown>) => { Object.assign(pc.config, updates); }),
    audio: (id: string, data: Buffer | string, ext = '.wav') => fs.writeFileSync(path.join(dir, id + ext), data),
    files: () => fs.readdirSync(dir).sort(),
    service: createBackupService({
      getRecordingsDir: () => dir,
      appVersion: '4.25.0',
      db: { listSessions: () => pc.meetings, importSessions: (...args) => pc.importSessions(...args) },
      config: {
        get: () => pc.config as unknown as Config,
        credentialKeys: CREDENTIALS,
        isCredentialLocked: (key) => locked.includes(key),
        apply: (updates) => pc.apply(updates),
      },
      logger: { info() {}, warn() {} },
    }),
    async restoreFrom(file: string, password?: string, withSettings = true, ids?: string[]) {
      const archive = await pc.service.open(file, password);
      try {
        return await pc.service.restore(archive, { ids: ids ?? pc.service.preview(archive).missing.map((m) => m.id), settings: withSettings });
      } finally {
        await archive.close();
      }
    },
  };
  return pc;
}

const file = (name = 'backup') => path.join(root, name);
const withKeys = () => settings({ theme: 'dark', geminiApiKey: 'SECRET-gemini', notionToken: 'SECRET-notion', notionApiKey: 'SECRET-notion', calendars: [CALENDAR] });

/** A zip made by hand, to hold what create() never writes. */
async function handmadeZip(entries: Record<string, unknown>) {
  const zip = new yazl.ZipFile();
  for (const [name, value] of Object.entries(entries)) zip.addBuffer(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)), name);
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
const manifest = { format: 'meetmind-backup', version: 1, createdAt: '2026-12-20T09:00:00.000Z', appVersion: '4.25.0' };

describe('backup and restore', () => {
  // Bigger than one encrypted chunk, and not a round number of them.
  const audio = Buffer.alloc(CHUNK_BYTES * 2 + 12345, 'meeting audio ');

  it.each([['without a password', undefined], ['with a password', 'correct horse']])('moves everything to an empty computer %s', async (_name, password) => {
    const old = computer('old', [meeting('a', { pauses: [{ at: 5, seconds: 60 }] }), meeting('b')], withKeys());
    old.audio('a', audio);
    const progress: number[] = [];
    await old.service.create(file(), { audio: true, settings: true, password }, { onProgress: (p) => progress.push(p) });
    expect(progress.at(-1)).toBe(1);
    expect(fs.readdirSync(root).sort()).toEqual(['backup', 'old']);

    const fresh = computer('new', []);
    expect(await fresh.service.needsPassword(file())).toBe(!!password);
    const archive = await fresh.service.open(file(), password);
    expect(fresh.service.preview(archive)).toMatchObject({
      meetings: 2, missing: [{ id: 'a', title: 'Meeting a', audioBytes: audio.length }, { id: 'b', audioBytes: 0 }], changed: [], hasSettings: true, hasKeys: !!password, localMeetings: 0,
    });
    await archive.close();

    const result = await fresh.restoreFrom(file(), password);
    expect(result).toEqual({ added: 2, replaced: 0, audioFiles: 1, settings: true, keys: password ? 3 : 0 });
    expect(fresh.meetings).toEqual([meeting('a', { pauses: [{ at: 5, seconds: 60 }], audio_path: path.join(fresh.dir, 'a.wav') }), meeting('b')]);
    expect(fs.readFileSync(path.join(fresh.dir, 'a.wav')).equals(audio)).toBe(true);
    expect(fresh.files()).toEqual(['a.wav']);
    expect(fresh.config).toMatchObject(password
      ? { theme: 'dark', geminiApiKey: 'SECRET-gemini', notionToken: 'SECRET-notion', calendars: [CALENDAR] }
      : { theme: 'dark', geminiApiKey: '', notionToken: '', calendars: [] });

    // Restoring again changes nothing.
    fresh.importSessions.mockClear();
    expect(await fresh.restoreFrom(file(), password, false)).toEqual({ added: 0, replaced: 0, audioFiles: 0, settings: false, keys: 0 });
    expect(fresh.importSessions).not.toHaveBeenCalled();
  });

  it('never writes credentials into a backup without a password', async () => {
    const pc = computer('old', [meeting('a')], withKeys());
    await pc.service.create(file(), { audio: false, settings: true });
    const archive = await pc.service.open(file());
    expect(JSON.stringify(archive.settings)).not.toMatch(/SECRET|secret-link/);
    expect(archive.settings?.settings).toMatchObject({ theme: 'dark' });
    await archive.close();
    await pc.service.create(file('locked'), { audio: false, settings: true, password: 'pw' });
    expect(fs.readFileSync(file('locked')).includes('meetings.json')).toBe(false);
  });

  it('keeps this computer’s meetings, settings it already has, and keys', async () => {
    const old = computer('old', [meeting('a', { title: 'Old title' }), meeting('b')], withKeys());
    await old.service.create(file(), { audio: false, settings: true, password: 'pw' });
    const pc = computer('new', [meeting('a', { title: 'Edited here' })], settings({ geminiApiKey: 'MINE', micDevice: 'Other mic' }), ['notionToken']);
    expect(await pc.restoreFrom(file(), 'pw')).toMatchObject({ added: 1 });
    expect(pc.meetings.map((m) => m.title)).toEqual(['Edited here', 'Meeting b']);
    expect(pc.config).toMatchObject({ geminiApiKey: 'MINE', micDevice: 'Other mic', theme: 'dark' });
    expect(pc.apply.mock.calls[0][0]).not.toHaveProperty('notionToken');
  });

  it('adds and replaces only the chosen meetings, keeping their audio and Notion page', async () => {
    const old = computer('old', ['a', 'b', 'c', 'd'].map((id) => meeting(id)));
    old.audio('a', 'old sound');
    await old.service.create(file(), { audio: true, settings: false });
    const mine = { audio_path: '/mine/a.wav', notion_page_url: 'https://notion.so/a' };
    const pc = computer('new', [
      meeting('a', { ...mine, title: 'Edited', notes: { title: 'Bad notes' } as Session['notes'], status: 'error', last_error: 'x' }),
      meeting('b', { transcript: [] }),
    ]);
    const archive = await pc.service.open(file());
    const preview = pc.service.preview(archive);
    await archive.close();
    expect(preview.missing.map((m) => m.id)).toEqual(['c', 'd']);
    expect(preview.changed.map(({ id, differs }) => [id, differs])).toEqual([['a', ['title', 'notes']], ['b', ['transcript']]]);

    expect(await pc.restoreFrom(file(), undefined, false, ['a', 'd', 'unknown'])).toMatchObject({ added: 1, replaced: 1, audioFiles: 0 });
    expect(pc.meetings).toEqual([meeting('a', mine), meeting('b', { transcript: [] }), meeting('d')]);
    expect(pc.files()).toEqual([]);
    expect(await pc.restoreFrom(file(), undefined, false, [])).toMatchObject({ added: 0, replaced: 0 });
  });

  it('refuses a wrong password, and a damaged or cut-off file, changing nothing', async () => {
    const old = computer('old', [meeting('a')], withKeys());
    old.audio('a', audio);
    await old.service.create(file(), { audio: true, settings: true, password: 'right' });
    const good = fs.readFileSync(file());
    const pc = computer('new', []);
    await expect(pc.service.open(file(), 'wrong')).rejects.toThrow('That password doesn’t open this backup.');

    const sealed = CHUNK_BYTES + 16;
    const damaged: Record<string, Buffer> = {
      'one changed byte in the audio': Buffer.from(good).fill(good[sealed + 500] ^ 1, sealed + 500, sealed + 501),
      'cut off mid-chunk': good.subarray(0, good.length - 100),
      'cut off at a chunk': good.subarray(0, 51 + sealed * 2),
      'chunks swapped': Buffer.concat([good.subarray(0, 51), good.subarray(51 + sealed, 51 + sealed * 2), good.subarray(51, 51 + sealed), good.subarray(51 + sealed * 2)]),
      'only a header': good.subarray(0, 51),
    };
    for (const [name, data] of Object.entries(damaged)) {
      fs.writeFileSync(file('bad'), data);
      await expect(pc.restoreFrom(file('bad'), 'right'), name).rejects.toThrow('damaged or incomplete');
    }
    expect(pc.meetings).toEqual([]);
    expect(pc.apply).not.toHaveBeenCalled();
    expect(pc.files()).toEqual([]);
  });

  it('notices damaged audio in a backup without a password', async () => {
    const old = computer('old', [meeting('a')]);
    old.audio('a', audio);
    await old.service.create(file(), { audio: true, settings: false });
    const data = fs.readFileSync(file());
    data[data.length >> 1] ^= 1;
    fs.writeFileSync(file(), data);
    const pc = computer('new', []);
    await expect(pc.restoreFrom(file())).rejects.toThrow('damaged or incomplete');
    expect(pc.meetings).toEqual([]);
    expect(pc.files()).toEqual([]);
  });

  it('refuses files that aren’t backups, or come from a newer version', async () => {
    const pc = computer('new', []);
    const cases: Array<[Buffer | string, string]> = [
      ['just some text', 'isn’t a MeetMind backup'],
      ['', 'isn’t a MeetMind backup'],
      [await handmadeZip({ 'photo.txt': 'hi' }), 'This isn’t a MeetMind backup.'],
      [await handmadeZip({ 'manifest.json': { ...manifest, version: 2 }, 'meetings.json': [] }), 'newer version'],
      [await handmadeZip({ 'manifest.json': manifest }), 'damaged'],
      [await handmadeZip({ 'manifest.json': manifest, 'meetings.json': '{not json' }), 'damaged'],
    ];
    for (const [data, message] of cases) {
      fs.writeFileSync(file(), data);
      await expect(pc.service.open(file())).rejects.toThrow(message);
    }
  });

  it('can’t be made to write outside the recordings folder', async () => {
    const pc = computer('new', []);
    fs.writeFileSync(file(), await handmadeZip({
      'manifest.json': manifest,
      'meetings.json': [{ ...meeting('ok'), audio_path: '/etc/passwd' }, meeting('../evil'), { id: 7 }, 'text', null],
      'audio/ok.wav': 'sound',
      'audio/ok.exe': 'no',
      'audio/sub/evil.wav': 'no',
      'audio/unknown.wav': 'no',
    }));
    expect(await pc.restoreFrom(file())).toMatchObject({ added: 1, audioFiles: 1 });
    expect(pc.meetings).toEqual([meeting('ok', { audio_path: path.join(pc.dir, 'ok.wav') })]);
    expect(pc.files()).toEqual(['ok.wav']);

    const evil = await handmadeZip({ 'manifest.json': manifest, 'meetings.json': [], 'audio/xx/evil.wav': 'no' });
    fs.writeFileSync(file(), Buffer.from(evil.toString('latin1').replaceAll('audio/xx/evil.wav', '../../../evil99.wav'), 'latin1'));
    await expect(pc.service.open(file())).rejects.toThrow('damaged');
  });

  it('takes the audio back out when the meetings can’t be saved', async () => {
    const old = computer('old', [meeting('a')], withKeys());
    old.audio('a', 'sound');
    await old.service.create(file(), { audio: true, settings: true });
    const pc = computer('new', []);
    pc.importSessions.mockImplementation(() => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); });
    await expect(pc.restoreFrom(file())).rejects.toThrow('There isn’t enough free space on the disk.');
    expect(pc.files()).toEqual([]);
    expect(pc.apply).not.toHaveBeenCalled();
  });

  it('keeps the audio of saved meetings when only the settings fail', async () => {
    const old = computer('old', [meeting('a')], withKeys());
    old.audio('a', 'sound');
    await old.service.create(file(), { audio: true, settings: true });
    const pc = computer('new', []);
    pc.apply.mockImplementation(() => { throw new Error('locked'); });
    await expect(pc.restoreFrom(file())).rejects.toThrow('locked');
    expect(pc.meetings).toHaveLength(1);
    expect(pc.files()).toEqual(['a.wav']);
  });

  it('cancelling leaves the older backup, or this computer, as it was', async () => {
    const old = computer('old', [meeting('a')]);
    old.audio('a', audio);
    fs.writeFileSync(file(), 'older backup');
    const stop = new AbortController();
    await expect(old.service.create(file(), { audio: true, settings: true }, { signal: stop.signal, onProgress: () => stop.abort() })).rejects.toThrow('Cancelled.');
    expect(fs.readFileSync(file(), 'utf8')).toBe('older backup');
    expect(fs.readdirSync(root).sort()).toEqual(['backup', 'old']);

    await old.service.create(file(), { audio: true, settings: true });
    const pc = computer('new', []);
    const archive = await pc.service.open(file());
    const cancel = new AbortController();
    await expect(pc.service.restore(archive, { ids: ['a'], settings: true }, { signal: cancel.signal, onProgress: () => cancel.abort() })).rejects.toThrow('Cancelled.');
    await archive.close();
    expect(pc.meetings).toEqual([]);
    expect(pc.files()).toEqual([]);
  });

  it('reports what a backup would hold', () => {
    const pc = computer('old', [meeting('a'), meeting('b')], settings(), ['groqApiKey']);
    pc.audio('a', 'sound');
    pc.audio('stray', 'not a meeting');
    expect(pc.service.info()).toEqual({ meetings: 2, audioFiles: 1, audioBytes: 5, lockedKeys: 1 });
  });
});

describe('backup rules', () => {
  it('sees a real difference, not another order of fields or where the audio is', () => {
    const saved = readMeetings([meeting('a', { notes: { title: 'T', summary: 'S' } as unknown as Session['notes'] })]);
    const same = meeting('a', { notes: { summary: 'S', title: 'T' } as unknown as Session['notes'], audio_path: '/x.wav', notion_page_url: 'https://notion.so/x', duration_seconds: 5 });
    expect(compareMeetings(saved, [same])).toEqual({ missing: [], changed: [] });
    expect(compareMeetings(saved, [{ ...same, pauses: [{ at: 1, seconds: 2 }] }]).changed[0].differs).toEqual(['details']);
    expect(compareMeetings(saved, []).missing).toEqual(saved);
  });

  it('accepts only plain audio names', () => {
    expect(parseAudioName('audio/3f2a-1.wav')).toEqual({ id: '3f2a-1', ext: '.wav' });
    for (const name of ['audio/../x.wav', 'audio/a\\b.wav', 'audio/a.exe', 'a.wav', 'audio/.wav', 'xaudio/a.wav', 'audio/a b.wav']) {
      expect(parseAudioName(name)).toBeNull();
    }
  });

  it('turns a meeting caught mid-way into one that can be retried', () => {
    const [transcribing, uploading, failed] = readMeetings([
      meeting('a', { status: 'transcribing', notes: null }), meeting('b', { status: 'uploading' }), meeting('c', { status: 'error', last_error: 'No key' }),
    ]);
    expect(transcribing).toMatchObject({ status: 'error', last_error: expect.stringContaining('backed up') });
    expect(uploading).toMatchObject({ status: 'complete', last_error: null });
    expect(failed).toMatchObject({ status: 'error', last_error: 'No key' });
  });

  it('drops wrongly typed fields and repeated meetings', () => {
    const [only, ...rest] = readMeetings([
      { id: 'a', title: 5, started_at: 'nonsense', duration_seconds: 'long', transcript: 'x', notes: 'y', meeting_platform: 'webex', status: 'weird', pauses: 3 },
      meeting('a'),
    ]);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ title: 'Untitled Meeting', started_at: null, duration_seconds: null, transcript: [], notes: null, meeting_platform: null, status: 'error', pauses: [] });
  });

  it('restores only known settings of the right type, never this computer’s own', () => {
    const plan = planSettings({
      settings: { theme: 'dark', maxSpeakers: '9', llmModels: { gemini: 3 }, autoLaunch: false, micDevice: 'x', recordingRetentionDays: 1, geminiApiKey: 'sneaky', secrets: {}, __proto__x: 1, language: 'ta-IN' },
      keys: { groqApiKey: 'k', geminiApiKey: 5, theme: 'dark', calendars: [CALENDAR, 'bad'] },
    }, settings(), CREDENTIALS, () => false);
    expect(plan).toEqual({ settings: { theme: 'dark', language: 'ta-IN' }, keys: { groqApiKey: 'k', calendars: [CALENDAR] } });
  });

  it('saves computer settings nowhere and credentials only when asked', () => {
    expect(pickSettings(withKeys(), CREDENTIALS, false)).toEqual({ settings: { theme: 'dark', language: 'en-US', llmModels: { gemini: 'a' }, maxSpeakers: 6 } });
    expect(Object.keys(pickSettings(withKeys(), CREDENTIALS, true).keys ?? {}).sort()).toEqual(['calendars', 'geminiApiKey', 'notionApiKey', 'notionToken']);
  });

  it('names files by local date and reads the manifest', () => {
    const day = new Date(2026, 0, 5, 23, 59);
    expect(backupFileName(false, day)).toBe('MeetMind-backup-2026-01-05.zip');
    expect(backupFileName(true, day)).toBe('MeetMind-backup-2026-01-05.meetmind');
    expect(readManifest({ ...manifest, createdAt: 'x' }).createdAt).toBe('');
  });
});
