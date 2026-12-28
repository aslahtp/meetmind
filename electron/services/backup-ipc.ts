// The backup:* IPC (Settings › Storage) around backup.ts and auto-backup.ts: file and folder pickers,
// progress and cancelling. The renderer never names a path: it only acts on what the user picked here.

import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import path from 'path';
import type { BackupOptions, IpcInvokeMap, OpenedBackup, Outcome } from '../shared';
import { errorMessage } from '../utils/errors';
import type { AutoBackupService } from './auto-backup';
import type { Archive, createBackupService } from './backup';
import { backupFileName } from './backup-format';
import type { BackupJobs } from './backup-jobs';

type BackupChannel = Extract<keyof IpcInvokeMap, `backup:${string}`>;

function handle<C extends BackupChannel>(
  channel: C,
  handler: (...args: IpcInvokeMap[C]['args']) => IpcInvokeMap[C]['result'] | Promise<IpcInvokeMap[C]['result']>,
) {
  ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: unknown[]) => handler(...(args as IpcInvokeMap[C]['args'])));
}

interface BackupIpcDeps {
  service: ReturnType<typeof createBackupService>;
  automatic: AutoBackupService;
  jobs: BackupJobs;
  getWindow: () => BrowserWindow | null;
  saveFolder: (folder: string) => void;
  /** Saves the password for the copies in that folder; empty = none. */
  savePassword: (password: string) => void;
}

function registerBackupIpc({ service, automatic, jobs, getWindow, saveFolder, savePassword }: BackupIpcDeps) {
  let opened: { file: string; archive: Archive | null } | null = null;
  let lastBackup: string | null = null;
  let chosenFolder: string | null = null;

  async function closeOpened() {
    const { archive } = opened ?? {};
    opened = null;
    await archive?.close().catch(() => {});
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
    const reason = jobs.reasonToWait();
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
    return jobs.run('backup', async (options_) => {
      const result = await service.create(filePath, { audio, settings, password }, options_);
      lastBackup = filePath;
      return { ...result, name: path.basename(filePath) };
    });
  });

  handle('backup:reveal', () => { if (lastBackup) shell.showItemInFolder(lastBackup); });

  handle('backup:choose', async () => {
    if (jobs.isRunning()) return { success: false, error: 'Another backup or restore is still running.' };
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

  handle('backup:open-auto', async (id) => {
    if (jobs.isRunning()) return { success: false, error: 'Another backup or restore is still running.' };
    if (!(await automatic.list()).some((backup) => backup.id === id)) return { success: false, error: 'That backup is no longer there.' };
    await closeOpened();
    return openArchive(automatic.file(id));
  });

  handle('backup:unlock', async (password) => {
    if (!opened || opened.archive) return { success: false, error: 'Choose the backup again.' };
    return openArchive(opened.file, String(password ?? ''));
  });

  handle('backup:restore', (options) => {
    const archive = opened?.archive;
    if (!archive) return { success: false, error: 'Choose the backup again.' };
    const ids = Array.isArray(options?.ids) ? options.ids.filter((id) => typeof id === 'string') : [];
    return jobs.run('restore', async (options_) => {
      try {
        await automatic.beforeRestore(options_.signal);
      } catch (err) {
        if (options_.signal.aborted) throw err;
        throw new Error(`Nothing was restored, because what you have now couldn’t be backed up first. ${errorMessage(err)}`);
      }
      return service.restore(archive, { ids, settings: options?.settings === true }, options_);
    });
  });

  handle('backup:cancel', () => { jobs.cancel(); });
  handle('backup:close', async () => { if (!jobs.isRestoring()) await closeOpened(); });

  // ── Automatic backups ─────────────────────────────────────────────────────
  handle('backup:auto-status', () => automatic.status());
  handle('backup:auto-run', () => automatic.run());
  handle('backup:delete-auto', () => automatic.deleteAll());

  handle('backup:choose-folder', async () => {
    const openOptions = { title: 'Choose a folder for backups', properties: ['openDirectory' as const, 'createDirectory' as const] };
    const win = getWindow();
    const { canceled, filePaths } = await (win ? dialog.showOpenDialog(win, openOptions) : dialog.showOpenDialog(openOptions));
    if (canceled || !filePaths[0]) return { success: false, error: 'Cancelled.', cancelled: true };
    chosenFolder = filePaths[0];
    return { success: true, path: chosenFolder };
  });

  handle('backup:set-folder', async (password) => {
    if (!chosenFolder) return { success: false, error: 'Choose the folder again.' };
    savePassword(String(password ?? ''));
    saveFolder(chosenFolder);
    chosenFolder = null;
    return automatic.folderChanged();
  });

  handle('backup:set-folder-password', async (password) => {
    savePassword(String(password ?? ''));
    return automatic.folderChanged();
  });

  handle('backup:remove-folder', async () => {
    saveFolder('');
    savePassword('');
    await automatic.folderChanged();
  });
}

export { registerBackupIpc };
