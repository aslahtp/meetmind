// Automatic backups: one on this computer in userData/backups, and optionally a second copy in a
// folder the user chose. backup.ts writes the files and auto-backup-rules.ts decides when and which
// ones go. Everything this needs from the app is passed in, so the module has no electron import.
//
// The copy for the folder is finished here first and then moved over in one piece, so a sync app
// such as OneDrive never sees half a file. The folder itself is never created: when a USB drive is
// unplugged, its path must not become an ordinary folder on this computer.

import { createHash, randomBytes } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { AutoBackupKind, AutoBackupStatus, BackupOutcome, Config } from '../shared';
import type * as SessionsDb from '../db/sessions';
import { writeFileAtomic } from '../utils/atomic-file';
import { errorCode, errorMessage } from '../utils/errors';
import type { createBackupService } from './backup';
import { BackupError } from './backup-crypto';
import { pickSettings } from './backup-format';
import type { BackupJobs } from './backup-jobs';
import { autoBackupName, computerFolderName, expired, isDue, isLeftover, newestFirst } from './auto-backup-rules';

const CHECK_EVERY_MS = 15 * 60 * 1000;
const FOLDER_WARNING_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_FILE = 'state.json';
const COPY_FILE = 'copy.tmp';

/** Kept next to the backups, so losing it costs one extra backup at most. */
interface State {
  computerId: string;
  /** App version of the last start; a new one is a reason for a backup. */
  version: string;
  /** Contents of the newest backup here. */
  hash: string;
  folderCopiedAt: string | null;
  folderFailingSince: string | null;
  folderWarned: boolean;
}

interface AutoBackupDeps {
  /** userData/backups */
  dir: string;
  appVersion: string;
  hostname: string;
  service: Pick<ReturnType<typeof createBackupService>, 'create'>;
  jobs: Pick<BackupJobs, 'run' | 'reasonToWait'>;
  db: Pick<typeof SessionsDb, 'listSessions' | 'getRevision' | 'getSessionCount'>;
  config: {
    get: () => Config;
    credentialKeys: string[];
    password: () => { password: string; locked: boolean };
  };
  onChange: () => void;
  /** Tells the user the folder has had no copy for a week. */
  warnAboutFolder: (problem: string) => void;
  /** The copy from before 4.27.1 (db/safety-copy.ts) can hold deleted meetings too. */
  deleteSafetyCopy: () => void;
  logger: { info(message: string, data?: unknown): void; warn(message: string, data?: unknown): void };
  now?: () => Date;
}

function folderProblem(err: unknown): string {
  if (err instanceof BackupError) return err.message;
  switch (errorCode(err)) {
    case 'ENOENT':
    case 'ENOTDIR':
      return 'The folder can’t be found. If it’s on a USB or network drive, connect it.';
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'MeetMind isn’t allowed to save in that folder.';
    case 'ENOSPC':
      return 'There isn’t enough free space in that folder.';
    default:
      return errorMessage(err);
  }
}

function createAutoBackup({ dir, appVersion, hostname, service, jobs, db, config, onChange, warnAboutFolder, deleteSafetyCopy, logger, now = () => new Date() }: AutoBackupDeps) {
  let state: State | null = null;
  let problem: string | null = null;
  let folderFailure: string | null = null;
  let meetingFinished = false;
  let timer: NodeJS.Timeout | null = null;
  let folderTidied = '';
  let hashed: { revision: number; hash: string } | null = null;

  async function loadState(): Promise<State> {
    if (state) return state;
    let saved: Partial<State> = {};
    try {
      const value: unknown = JSON.parse(await fs.readFile(path.join(dir, STATE_FILE), 'utf8'));
      if (value && typeof value === 'object') saved = value;
    } catch { /* first run, or unreadable: start over */ }
    const word = (value: unknown) => (typeof value === 'string' ? value : '');
    state = {
      computerId: /^[0-9a-f]{4}$/.test(word(saved.computerId)) ? word(saved.computerId) : randomBytes(2).toString('hex'),
      version: word(saved.version),
      hash: word(saved.hash),
      folderCopiedAt: word(saved.folderCopiedAt) || null,
      folderFailingSince: word(saved.folderFailingSince) || null,
      folderWarned: saved.folderWarned === true,
    };
    return state;
  }

  async function saveState(changes: Partial<State>) {
    state = { ...await loadState(), ...changes };
    await fs.mkdir(dir, { recursive: true });
    writeFileAtomic(path.join(dir, STATE_FILE), JSON.stringify(state));
  }

  async function namesIn(folder: string): Promise<string[]> {
    try {
      return await fs.readdir(folder);
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return [];
      throw err;
    }
  }

  /** The automatic backups on this computer, newest first. */
  const list = async () => newestFirst(await namesIn(dir));

  const folderHere = async (folder: string) => path.join(folder, computerFolderName(hostname, (await loadState()).computerId));

  /** What a backup made now would hold. Only the meetings' part is slow, and only they have a revision. */
  function contentHash() {
    const revision = db.getRevision();
    if (hashed?.revision !== revision) {
      hashed = { revision, hash: createHash('sha256').update(JSON.stringify(db.listSessions())).digest('hex') };
    }
    const settings = JSON.stringify(pickSettings(config.get(), config.credentialKeys, false));
    return createHash('sha256').update(hashed.hash).update(settings).digest('hex');
  }

  async function removeExpired(folder: string) {
    const { autoBackup, autoBackupKeepDays } = config.get();
    const names = await namesIn(folder);
    const keepNewest = autoBackup !== 'off' && db.getSessionCount() > 0;
    const old = [...expired(names, { now: now(), keepDays: autoBackupKeepDays, keepNewest }), ...names.filter(isLeftover)];
    // One that can't be deleted (open in another app) waits for the next time: the backup itself is made.
    let failed = 0;
    for (const name of old) await fs.rm(path.join(folder, name), { force: true }).catch(() => { failed += 1; });
    if (old.length > 0) logger.info('Removed old automatic backups', { count: old.length - failed, failed });
  }

  /** Expired copies go from the folder too when there is nothing new to copy, once a day. */
  async function tidyFolder() {
    const { autoBackupFolder } = config.get();
    const today = now().toDateString();
    if (!autoBackupFolder || folderTidied === today) return;
    folderTidied = today;
    await removeExpired(await folderHere(autoBackupFolder)).catch((err) => {
      logger.warn('Could not remove old backup copies from the folder', { error: errorMessage(err) });
    });
  }

  async function backUpHere(kind: AutoBackupKind, signal: AbortSignal) {
    try {
      await fs.mkdir(dir, { recursive: true });
      const hash = contentHash();
      const name = autoBackupName(kind, db.getSessionCount(), false, now());
      await service.create(path.join(dir, name), { audio: false, settings: true }, { signal });
      problem = null;
      await saveState({ hash });
      await removeExpired(dir);
    } catch (err) {
      if (!signal.aborted) problem = errorMessage(err);
      throw err;
    }
  }

  /** Copies what is here now to the chosen folder. Failing is recorded, not thrown: the backup here is made. */
  async function copyToFolder(signal: AbortSignal) {
    const folder = config.get().autoBackupFolder;
    if (!folder) return;
    const temporary = path.join(dir, COPY_FILE);
    try {
      const { password, locked } = config.password();
      if (locked) throw new BackupError('The password for these copies is locked. Unlock your saved keys in Settings › System.');
      if (!(await fs.stat(folder)).isDirectory()) throw Object.assign(new Error('Not a folder'), { code: 'ENOTDIR' });
      const target = await folderHere(folder);
      await fs.mkdir(target).catch((err) => { if (errorCode(err) !== 'EEXIST') throw err; });
      await fs.mkdir(dir, { recursive: true });
      await service.create(temporary, { audio: false, settings: true, password: password || undefined }, { signal });
      const name = autoBackupName('auto', db.getSessionCount(), !!password, now());
      const partial = path.join(target, `${name}.partial`);
      try {
        await fs.copyFile(temporary, partial);
        await fs.rename(partial, path.join(target, name));
      } catch (err) {
        await fs.rm(partial, { force: true }).catch(() => {});
        throw err;
      }
      folderFailure = null;
      await saveState({ folderCopiedAt: now().toISOString(), folderFailingSince: null, folderWarned: false });
      await removeExpired(target);
      logger.info('Copied a backup to the chosen folder', { encrypted: !!password });
    } catch (err) {
      if (signal.aborted) return;
      folderFailure = folderProblem(err);
      logger.warn('Could not copy a backup to the chosen folder', { problem: folderFailure });
      const { folderFailingSince, folderWarned } = await loadState();
      const since = folderFailingSince ?? now().toISOString();
      const warn = !folderWarned && now().getTime() - new Date(since).getTime() >= FOLDER_WARNING_MS;
      if (warn) warnAboutFolder(folderFailure);
      if (warn || !folderFailingSince) await saveState({ folderFailingSince: since, folderWarned: folderWarned || warn });
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
  }

  /** Makes the backup the schedule asks for, if anything changed, and any copy the folder is missing. */
  async function check() {
    if (jobs.reasonToWait()) return;   // a missed one is made at the next check
    const { autoBackup: frequency, autoBackupFolder } = config.get();
    const saved = await loadState();
    const newVersion = saved.version !== appVersion;
    if (frequency === 'off' || db.getSessionCount() === 0) {
      await removeExpired(dir);
      await tidyFolder();
      if (newVersion) await saveState({ version: appVersion });
      return;
    }
    const [newest] = await list();
    const due = newVersion || isDue({ frequency, last: newest?.createdAt ?? null, now: now(), meetingFinished });
    const makeHere = due && (!newest || saved.hash !== contentHash());
    // The folder follows the backups here: it needs a copy when its last one is older than the newest
    // here, not whenever something changed, or it would get one at every check.
    const behind = !!newest && (!saved.folderCopiedAt || saved.folderCopiedAt < newest.createdAt);
    const makeCopy = !!autoBackupFolder && (makeHere || behind);
    if (makeHere || makeCopy) {
      const outcome = await jobs.run('automatic', async ({ signal }) => {
        if (makeHere) await backUpHere(newVersion && saved.version ? 'update' : 'auto', signal);
        if (makeCopy) await copyToFolder(signal);
        return {};
      });
      onChange();
      if (!outcome.success) return;
    } else {
      await removeExpired(dir);
      await tidyFolder();
    }
    meetingFinished = false;
    if (newVersion) await saveState({ version: appVersion });
  }

  function checkSoon() {
    check().catch((err) => logger.warn('The automatic backup check failed', { error: errorMessage(err) }));
  }

  /** "Back up now". */
  async function run(): Promise<BackupOutcome<object>> {
    if (db.getSessionCount() === 0) return { success: false, error: 'There are no meetings to back up yet.' };
    const outcome = await jobs.run('automatic', async ({ signal }) => {
      await backUpHere('now', signal);
      await copyToFolder(signal);
      return {};
    });
    onChange();
    return outcome;
  }

  /** The way back from a restore. Runs inside the restore's own job; throws when it can't be made. */
  async function beforeRestore(signal: AbortSignal) {
    if (db.getSessionCount() === 0) return;
    await backUpHere('restore', signal);
    onChange();
  }

  /** After the folder or its password changed: forgets the old one's state and copies there now. */
  async function folderChanged(): Promise<BackupOutcome<object>> {
    folderFailure = null;
    await saveState({ folderCopiedAt: null, folderFailingSince: null, folderWarned: false });
    const outcome = config.get().autoBackupFolder && db.getSessionCount() > 0
      ? await jobs.run('automatic', async ({ signal }) => { await copyToFolder(signal); return {}; })
      : { success: true as const };
    onChange();
    return outcome;
  }

  /** Deletes the automatic backups here and in the folder. Files MeetMind didn't make by itself stay. */
  async function deleteAll(): Promise<BackupOutcome<{ folderFailed: boolean }>> {
    const removeFrom = async (folder: string) => {
      const names = await namesIn(folder);
      for (const { id } of newestFirst(names)) await fs.rm(path.join(folder, id), { force: true });
      for (const name of names.filter(isLeftover)) await fs.rm(path.join(folder, name), { force: true });
    };
    const outcome = await jobs.run('automatic', async () => {
      await removeFrom(dir);
      deleteSafetyCopy();
      const folder = config.get().autoBackupFolder;
      let folderFailed = false;
      if (folder) {
        try {
          await fs.stat(folder);
          await removeFrom(await folderHere(folder));
        } catch (err) {
          folderFailed = true;
          logger.warn('Could not delete the backup copies in the folder', { error: errorMessage(err) });
        }
      }
      if (!folderFailed) await saveState({ folderCopiedAt: null });
      return { folderFailed };
    });
    onChange();
    return outcome;
  }

  async function status(): Promise<AutoBackupStatus> {
    const { autoBackupFolder } = config.get();
    const { folderCopiedAt } = await loadState();
    const { password, locked } = config.password();
    return {
      backups: await list(),
      problem,
      folder: autoBackupFolder
        ? { path: autoBackupFolder, copiedAt: folderCopiedAt, problem: folderFailure, hasPassword: !!password || locked }
        : null,
    };
  }

  return {
    check, checkSoon, run, beforeRestore, folderChanged, deleteAll, status, list,
    file: (id: string) => path.join(dir, id),
    /** Notes for a meeting were written: the "After each meeting" schedule wants a backup. */
    meetingDone() {
      meetingFinished = true;
      checkSoon();
    },
    start() {
      checkSoon();
      timer = setInterval(checkSoon, CHECK_EVERY_MS);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export type AutoBackupService = ReturnType<typeof createAutoBackup>;
export { createAutoBackup };
