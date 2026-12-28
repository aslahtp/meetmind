// Backup and restore (Settings › Storage): writes meetings, settings and optionally audio to one
// file, and adds or replaces chosen meetings from such a file. What goes in and what restoring
// changes is decided in backup-format.ts; the password protection is in backup-crypto.ts.
// Everything this needs from the app is passed in, so the module has no electron import.

import { randomBytes } from 'crypto';
import fs from 'fs';
import { open as openFile, type FileHandle } from 'fs/promises';
import path from 'path';
import { Readable, Transform, type TransformCallback } from 'stream';
import { pipeline } from 'stream/promises';
import { crc32 } from 'zlib';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import yazl from 'yazl';
import type { BackupInfo, BackupMeeting, BackupOptions, BackupPreview, Config, RestoreOptions, RestoreResult, Session } from '../shared';
import type * as SessionsDb from '../db/sessions';
import { errorCode, errorMessage } from '../utils/errors';
import { BackupError, CHUNK_BYTES, DAMAGED, createEncryptStream, isEncryptedBackup, openEncrypted, type DecryptedFile } from './backup-crypto';
import { compareMeetings, newManifest, parseAudioName, pickSettings, planSettings, readManifest, readMeetings, readSettings, replaceContents, type Manifest, type SavedSettings } from './backup-format';
import { AUDIO_EXTENSIONS, isRecordingId } from './storage-rules';

const RESTORE_DIR = '.restoring';
const MAX_JSON_BYTES = 512 * 1024 * 1024;
const DISK_RESERVE_BYTES = 200 * 1024 * 1024;

interface BackupDeps {
  getRecordingsDir: () => string;
  appVersion: string;
  /** electron/db/sessions.ts */
  db: Pick<typeof SessionsDb, 'listSessions' | 'importSessions'>;
  config: {
    get: () => Config;
    credentialKeys: string[];
    isCredentialLocked: (key: string) => boolean;
    /** Saves settings and applies them, as Settings does. */
    apply: (updates: Record<string, unknown>) => void;
  };
  logger: { info(message: string, data?: unknown): void; warn(message: string, data?: unknown): void };
}

interface RunOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

interface AudioFile {
  id: string;
  ext: string;
  size: number;
}

interface Archive {
  manifest: Manifest;
  meetings: Session[];
  settings: SavedSettings | null;
  audio: Map<string, AudioFile & { entry: Entry }>;
  openEntry: (entry: Entry) => Promise<Readable>;
  close: () => Promise<void>;
}

/** Calls back with the bytes that have passed through. */
function counter(onBytes: (total: number) => void) {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
      total += chunk.length;
      onBytes(total);
      done(null, chunk);
    },
  });
}

/** Fails at the end when the data isn't what was backed up. yauzl doesn't check this itself. */
function checksum(expected: number) {
  let crc = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
      crc = crc32(chunk, crc);
      done(null, chunk);
    },
    flush(done: TransformCallback) {
      done(crc === expected ? null : new BackupError(DAMAGED));
    },
  });
}

/** Lets yauzl read an encrypted backup, decrypting only the parts it asks for. */
class DecryptedReader extends yauzl.RandomAccessReader {
  constructor(private readonly source: DecryptedFile) {
    super();
  }

  override _readStreamForRange(start: number, end: number) {
    const { source } = this;
    async function* parts() {
      for (let at = start; at < end; at += CHUNK_BYTES) yield source.read(at, Math.min(CHUNK_BYTES, end - at));
    }
    return Readable.from(parts(), { objectMode: false });
  }
}

/** Turns a failure into words for the user; `signal` tells a cancelled run from a broken one. */
function friendly(err: unknown, signal?: AbortSignal): Error {
  if (signal?.aborted) return new BackupError('Cancelled.');
  if (err instanceof BackupError) return err;
  if (errorCode(err) === 'ENOSPC') return new BackupError('There isn’t enough free space on the disk.');
  if (errorCode(err) === 'EACCES' || errorCode(err) === 'EPERM') return new BackupError('MeetMind isn’t allowed to use that file or folder.');
  return new Error(errorMessage(err));
}

function createBackupService({ getRecordingsDir, appVersion, db, config, logger }: BackupDeps) {
  const restoreDir = () => path.join(getRecordingsDir(), RESTORE_DIR);

  function audioOf(id: string): AudioFile | null {
    if (!isRecordingId(id)) return null;
    for (const ext of AUDIO_EXTENSIONS) {
      try {
        const stat = fs.statSync(path.join(getRecordingsDir(), id + ext));
        if (stat.isFile() && stat.size > 0) return { id, ext, size: stat.size };
      } catch { /* no such file */ }
    }
    return null;
  }

  const listAudio = (meetings: Session[]) => meetings.map((m) => audioOf(m.id)).filter((a): a is AudioFile => a !== null);
  const totalSize = (files: AudioFile[]) => files.reduce((sum, file) => sum + file.size, 0);

  function info(): BackupInfo {
    const meetings = db.listSessions();
    const audio = listAudio(meetings);
    return {
      meetings: meetings.length,
      audioFiles: audio.length,
      audioBytes: totalSize(audio),
      lockedKeys: config.credentialKeys.filter(config.isCredentialLocked).length,
    };
  }

  /** Writes a backup to `target`, replacing a file there only once the new one is complete. */
  async function create(target: string, { audio, settings, password }: BackupOptions, { onProgress, signal }: RunOptions = {}) {
    const meetings = db.listSessions();
    const files = audio ? listAudio(meetings) : [];
    // The path is this computer's; restoring links the audio again.
    const meetingsJson = Buffer.from(JSON.stringify(meetings.map((m) => ({ ...m, audio_path: null }))));
    const total = totalSize(files) + meetingsJson.length;
    const partial = `${target}.partial`;

    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify(newManifest(appVersion))), 'manifest.json');
    zip.addBuffer(meetingsJson, 'meetings.json');
    if (settings) {
      zip.addBuffer(Buffer.from(JSON.stringify(pickSettings(config.get(), config.credentialKeys, !!password))), 'settings.json');
    }
    const output = zip.outputStream as Readable;
    zip.on('error', (err: Error) => output.destroy(err));
    for (const { id, ext, size } of files) {
      zip.addReadStreamLazy(`audio/${id}${ext}`, { size, compress: false }, (done) => {
        done(null, fs.createReadStream(path.join(getRecordingsDir(), id + ext)));
      });
    }
    zip.end();

    try {
      const steps: NodeJS.ReadWriteStream[] = [counter((bytes) => onProgress?.(Math.min(1, bytes / total)))];
      if (password) steps.push(await createEncryptStream(password));
      await pipeline([output, ...steps, fs.createWriteStream(partial, { flush: true })], { signal });
      fs.renameSync(partial, target);
    } catch (err) {
      fs.rmSync(partial, { force: true });
      throw friendly(err, signal);
    }
    const bytes = fs.statSync(target).size;
    logger.info('Backup created', { meetings: meetings.length, audioFiles: files.length, settings, encrypted: !!password, bytes });
    return { bytes, meetings: meetings.length };
  }

  async function needsPassword(file: string) {
    const handle = await openFile(file, 'r');
    try {
      return await isEncryptedBackup(handle);
    } finally {
      await handle.close();
    }
  }

  async function openZip(handle: FileHandle, file: string, password?: string): Promise<ZipFile> {
    // Entry names are checked by yauzl (no absolute or ../ paths) and again by name below.
    const options = { lazyEntries: true, autoClose: false };
    if (!(await isEncryptedBackup(handle))) return yauzl.openPromise(file, options);
    const source = await openEncrypted(handle, password || '');
    return yauzl.fromRandomAccessReaderPromise(new DecryptedReader(source), source.size, options);
  }

  /** Reads everything but the audio. The caller closes it. */
  async function open(file: string, password?: string): Promise<Archive> {
    const handle = await openFile(file, 'r');
    let zip: ZipFile | null = null;
    const close = async () => {
      zip?.close();
      await handle.close();
    };
    try {
      const archive = await openZip(handle, file, password);
      zip = archive;
      const openEntry = async (entry: Entry) => {
        const stream = await archive.openReadStreamPromise(entry);
        const checked = checksum(entry.crc32);
        stream.on('error', (err) => checked.destroy(err));
        return stream.pipe(checked);
      };

      const json = new Map<string, Entry>();
      const audio: Archive['audio'] = new Map();
      for await (const entry of archive.eachEntry()) {
        const recording = parseAudioName(entry.fileName);
        if (recording) audio.set(recording.id, { ...recording, size: entry.uncompressedSize, entry });
        else json.set(entry.fileName, entry);
      }
      const readJson = async (name: string): Promise<unknown> => {
        const entry = json.get(name);
        if (!entry) return undefined;
        if (entry.uncompressedSize > MAX_JSON_BYTES) throw new BackupError(DAMAGED);
        const parts: Buffer[] = [];
        for await (const part of await openEntry(entry)) parts.push(part as Buffer);
        return JSON.parse(Buffer.concat(parts).toString('utf8'));
      };

      const manifest = readManifest(await readJson('manifest.json'));
      const meetings = readMeetings(await readJson('meetings.json'));
      const saved = await readJson('settings.json');
      return { manifest, meetings, settings: saved === undefined ? null : readSettings(saved), audio, openEntry, close };
    } catch (err) {
      await close().catch(() => {});
      if (err instanceof BackupError) throw err;
      logger.warn('Could not read a backup', { error: errorMessage(err) });
      throw new BackupError(zip ? DAMAGED : 'This isn’t a MeetMind backup, or the file is damaged.');
    }
  }

  /** The chosen meetings to add, with their audio, and those to replace. */
  function plan({ meetings, audio }: Archive, ids: string[]) {
    const chosen = new Set(ids);
    const here = db.listSessions();
    const { missing, changed } = compareMeetings(meetings.filter((m) => chosen.has(m.id)), here);
    const local = new Map(here.map((m) => [m.id, m]));
    const replaced = changed.flatMap(({ meeting }) => {
      const mine = local.get(meeting.id);
      return mine ? [replaceContents(mine, meeting)] : [];
    });
    return { added: missing, replaced, files: missing.map((m) => audio.get(m.id)).filter((a) => a !== undefined) };
  }

  function preview(archive: Archive): BackupPreview {
    const here = db.listSessions();
    const { missing, changed } = compareMeetings(archive.meetings, here);
    const describe = ({ id, title, started_at }: Session): BackupMeeting =>
      ({ id, title, startedAt: started_at, audioBytes: archive.audio.get(id)?.size ?? 0 });
    const newest = (a: BackupMeeting, b: BackupMeeting) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '');
    return {
      createdAt: archive.manifest.createdAt,
      appVersion: archive.manifest.appVersion,
      meetings: archive.meetings.length,
      missing: missing.map(describe).sort(newest),
      changed: changed.map(({ meeting, differs }) => ({ ...describe(meeting), differs })).sort(newest),
      hasSettings: !!archive.settings,
      hasKeys: !!archive.settings?.keys,
      localMeetings: here.length,
      retentionDays: config.get().recordingRetentionDays,
    };
  }

  /**
   * Adds the chosen meetings that aren't here, with their audio, replaces the chosen ones that are
   * (their audio here stays), and optionally restores the settings. Nothing in
   * the app changes until all audio has been read and checked; from then on it can't be cancelled,
   * and if saving the meetings fails they are taken out again.
   */
  async function restore(archive: Archive, { ids, settings }: RestoreOptions, { onProgress, signal }: RunOptions = {}): Promise<RestoreResult> {
    const recordingsDir = getRecordingsDir();
    const { files } = plan(archive, ids);
    const total = totalSize(files);
    const staging = path.join(restoreDir(), randomBytes(6).toString('hex'));
    const placed: string[] = [];
    let saved = false;
    try {
      fs.mkdirSync(staging, { recursive: true });
      const { bavail, bsize } = await fs.promises.statfs(staging);
      if (total > 0 && bavail * bsize < total + DISK_RESERVE_BYTES) throw new BackupError('There isn’t enough free space on the disk for the audio in this backup.');

      let before = 0;
      for (const file of files) {
        await pipeline(
          await archive.openEntry(file.entry),
          counter((bytes) => onProgress?.((before + bytes) / total)),
          fs.createWriteStream(path.join(staging, file.id + file.ext), { flush: true }),
          { signal },
        );
        before += file.size;
      }
      signal?.throwIfAborted();

      // Again: a meeting may have been added while the audio was read.
      const { added, replaced } = plan(archive, ids);
      const meetings = added.map((meeting) => {
        const file = archive.audio.get(meeting.id);
        if (!file) return meeting;
        const target = path.join(recordingsDir, file.id + file.ext);
        if (!fs.existsSync(target)) {
          fs.renameSync(path.join(staging, file.id + file.ext), target);
          placed.push(target);
        }
        return { ...meeting, audio_path: target, audio_deleted_at: null };
      });
      if (meetings.length + replaced.length > 0) db.importSessions(meetings, replaced);
      saved = true;   // the audio now belongs to saved meetings

      const updates = settings && archive.settings
        ? planSettings(archive.settings, config.get(), config.credentialKeys, config.isCredentialLocked)
        : { settings: {}, keys: {} };
      config.apply({ ...updates.settings, ...updates.keys });
      const result = {
        added: meetings.length,
        replaced: replaced.length,
        audioFiles: placed.length,
        settings: Object.keys(updates.settings).length > 0,
        // The Notion token is saved under two names.
        keys: Object.keys(updates.keys).filter((key) => key !== 'notionApiKey').length,
      };
      logger.info('Backup restored', { ...result, madeBy: archive.manifest.appVersion });
      return result;
    } catch (err) {
      if (!saved) for (const file of placed) fs.rmSync(file, { force: true });
      throw friendly(err, signal);
    } finally {
      fs.rmSync(restoreDir(), { recursive: true, force: true });
    }
  }

  /** Audio left by a restore the app didn't live to finish. Its meetings were never added. */
  function removeLeftovers() {
    fs.rmSync(restoreDir(), { recursive: true, force: true });
  }

  return { info, create, needsPassword, open, preview, restore, removeLeftovers };
}

export type { Archive };
export { createBackupService };
