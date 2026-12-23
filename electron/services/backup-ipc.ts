// The backup:* IPC (Settings › Storage) around backup.ts: file pickers, one job at a time, progress
// and cancelling. The renderer never names a file: it only acts on the one the user picked here.

import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import path from 'path';
import type { BackupOptions, BackupOutcome, IpcEventMap, IpcInvokeMap, OpenedBackup, Outcome } from '../shared';
import { errorMessage } from '../utils/errors';
import logger from '../utils/logger';
import type { Archive, createBackupService } from './backup';
import { backupFileName } from './backup-format';

type BackupChannel = Extract<keyof IpcInvokeMap, `backup:${string}`>;

function handle<C extends BackupChannel>(
  channel: C,
  handler: (...args: IpcInvokeMap[C]['args']) => IpcInvokeMap[C]['result'] | Promise<IpcInvokeMap[C]['result']>,
) {
  ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: unknown[]) => handler(...(args as IpcInvokeMap[C]['args'])));
}

interface BackupIpcDeps {
  service: ReturnType<typeof createBackupService>;
  getWindow: () => BrowserWindow | null;
  /** Why a backup or restore can't run right now, or null. */
  blockedBy: () => string | null;
  sendProgress: (progress: IpcEventMap['backup:progress']) => void;
}

function registerBackupIpc({ service, getWindow, blockedBy, sendProgress }: BackupIpcDeps) {
  let job: { kind: 'backup' | 'restore'; abort: AbortController } | null = null;
  let opened: { file: string; archive: Archive | null } | null = null;
  let lastBackup: string | null = null;

  async function closeOpened() {
    const { archive } = opened ?? {};
    opened = null;
    await archive?.close().catch(() => {});
  }

  /** Runs one job, answering with its result or what went wrong. */
  async function run<T extends object>(kind: 'backup' | 'restore', work: (options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => Promise<T>): Promise<BackupOutcome<T>> {
    const reason = job ? 'Another backup or restore is still running.' : blockedBy();
    if (reason) return { success: false as const, error: reason };
    const current = { kind, abort: new AbortController() };
    job = current;
    let shown = -1;
    try {
      const result = await work({
        signal: current.abort.signal,
        onProgress: (fraction) => {
          const percent = Math.floor(fraction * 100);
          if (percent !== shown) sendProgress({ fraction });
          shown = percent;
        },
      });
      return { success: true as const, ...result };
    } catch (err) {
      if (!current.abort.signal.aborted) logger.error(`The ${kind} failed`, { error: errorMessage(err) });
      return { success: false as const, error: errorMessage(err), cancelled: current.abort.signal.aborted };
    } finally {
      job = null;
    }
  }

  async function openArchive(file: string, password?: string): Promise<Outcome<OpenedBackup>> {
    const name = path.basename(file);
    try {
      if (password === undefined && await service.needsPassword(file)) {
        opened = { file, archive: null };
        return { success: true, name, needsPassword: true };
      }
      const archive = await service.open(file, password);
      opened = { file, archive };
      return { success: true, name, needsPassword: false, preview: service.preview(archive) };
    } catch (err) {
      return { success: false, error: errorMessage(err) };
    }
  }

  handle('backup:info', () => service.info());

  handle('backup:create', async (options) => {
    const { audio, settings, password }: BackupOptions = {
      audio: options?.audio === true,
      settings: options?.settings === true,
      password: typeof options?.password === 'string' && options.password ? options.password : undefined,
    };
    const reason = blockedBy();
    if (reason) return { success: false, error: reason };
    const extension = password ? 'meetmind' : 'zip';
    const saveOptions = {
      title: 'Save backup',
      defaultPath: path.join(app.getPath('documents'), backupFileName(!!password)),
      filters: [{ name: 'MeetMind backup', extensions: [extension] }],
    };
    const win = getWindow();
    const { canceled, filePath } = await (win ? dialog.showSaveDialog(win, saveOptions) : dialog.showSaveDialog(saveOptions));
    if (canceled || !filePath) return { success: false, error: 'Cancelled.', cancelled: true };
    return run('backup', async (options_) => {
      const result = await service.create(filePath, { audio, settings, password }, options_);
      lastBackup = filePath;
      return { ...result, name: path.basename(filePath) };
    });
  });

  handle('backup:reveal', () => { if (lastBackup) shell.showItemInFolder(lastBackup); });

  handle('backup:choose', async () => {
    if (job) return { success: false, error: 'Another backup or restore is still running.' };
    const openOptions = {
      title: 'Choose a MeetMind backup',
      properties: ['openFile' as const],
      filters: [{ name: 'MeetMind backup', extensions: ['zip', 'meetmind'] }],
    };
    const win = getWindow();
    const { canceled, filePaths } = await (win ? dialog.showOpenDialog(win, openOptions) : dialog.showOpenDialog(openOptions));
    if (canceled || !filePaths[0]) return { success: false, error: 'Cancelled.', cancelled: true };
    await closeOpened();
    return openArchive(filePaths[0]);
  });

  handle('backup:unlock', async (password) => {
    if (!opened || opened.archive) return { success: false, error: 'Choose the backup again.' };
    return openArchive(opened.file, String(password ?? ''));
  });

  handle('backup:restore', (options) => {
    const archive = opened?.archive;
    if (!archive) return { success: false, error: 'Choose the backup again.' };
    return run('restore', (options_) => service.restore(archive, { settings: options?.settings === true }, options_));
  });

  handle('backup:cancel', () => { job?.abort.abort(); });
  handle('backup:close', async () => { if (!job) await closeOpened(); });

  return {
    isRunning: () => job !== null,
    isRestoring: () => job?.kind === 'restore',
    cancel: () => job?.abort.abort(),
  };
}

export { registerBackupIpc };
