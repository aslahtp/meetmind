import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Download, FolderPlus, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import type { AutoBackupStatus, BackupInfo, BackupOutcome, OpenedBackup, RestoreResult } from '@shared';
import { useApp } from '../../lib/app-context';
import { FREQUENCY_OPTIONS, KEEP_OPTIONS, backupTime, restoreToast } from '../../lib/backup';
import { errorMessage } from '../../lib/errors';
import { formatBytes, plural } from '../../lib/format';
import { SegmentedControl, StatusDot } from '../ui/index';
import { SettingsGroup } from './SettingsParts';
import { ChooseBackupDialog, CreateBackupDialog, FolderPasswordDialog, RestoreBackupDialog } from './BackupDialogs';

interface BackupCardProps {
  /** Whether the Storage tab is showing. */
  active: boolean;
  /** Called when a restore changed settings, so the form can show them. */
  onSettingsRestored: () => void;
}

type Busy = 'run' | 'folder' | 'delete';

const Problem = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-8 text-caption text-signal mt-8" role="alert">
    <StatusDot tone="error" className="mt-4" />
    {children}
  </p>
);

// Settings › Storage: automatic backups, a second copy in a folder, and restoring.
export default function BackupCard({ active, onSettingsRestored }: BackupCardProps) {
  const { addToast, confirm, config, updateConfig } = useApp();
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [status, setStatus] = useState<AutoBackupStatus | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [creating, setCreating] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [folderDialog, setFolderDialog] = useState<{ path: string; changing: boolean } | null>(null);

  const frequency = config?.autoBackup ?? 'daily';
  const keepDays = config?.autoBackupKeepDays ?? 30;
  const folder = status?.folder ?? null;
  const last = status?.backups[0];
  const noMeetings = !info || info.meetings === 0;

  const load = useCallback(async () => {
    try {
      const [nextInfo, nextStatus] = await Promise.all([window.meetmind.backup.info(), window.meetmind.backup.autoStatus()]);
      setInfo(nextInfo);
      setStatus(nextStatus);
    } catch { /* keep the last numbers */ }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    load();
    const stop = [window.meetmind.on('sessions:changed', () => load()), window.meetmind.on('backup:changed', () => load())];
    return () => { for (const off of stop) off?.(); };
  }, [active, load]);

  /** Runs one action, showing what went wrong. Resolves to its result, or null when it failed. */
  const act = async <T extends object>(kind: Busy, failure: string, work: () => Promise<BackupOutcome<T>>) => {
    setBusy(kind);
    try {
      const result = await work();
      if (result.success) return result;
      if (!result.cancelled) addToast(`${failure}: ${result.error}`, 'error');
    } catch (err) {
      addToast(`${failure}: ${errorMessage(err) || 'unknown error'}`, 'error');
    } finally {
      setBusy(null);
      load();
    }
    return null;
  };

  const saveSetting = async (key: 'autoBackup' | 'autoBackupKeepDays', value: string | number) => {
    try {
      await updateConfig(key, value as never);
    } catch (err) {
      addToast(`Couldn’t save that: ${errorMessage(err)}`, 'error');
    }
  };

  const backUpNow = async () => {
    if (!(await act('run', 'Couldn’t back up', () => window.meetmind.backup.autoRun()))) return;
    const now = await window.meetmind.backup.autoStatus();
    if (now.folder?.problem) addToast('Backed up on this computer, but not to your folder.', 'warning');
    else addToast(now.folder ? 'Backed up here and to your folder.' : 'Backed up.', 'success');
  };

  const chooseFolder = async () => {
    const result = await act('folder', 'Couldn’t use that folder', () => window.meetmind.backup.chooseFolder());
    if (result) setFolderDialog({ path: result.path, changing: false });
  };

  const saveFolder = async (password: string) => {
    const result = folderDialog?.changing
      ? await window.meetmind.backup.setFolderPassword(password)
      : await window.meetmind.backup.setFolder(password);
    await load();
    // The folder is saved either way; a copy that failed is explained in the card.
    if (!result.success && !(await window.meetmind.backup.autoStatus()).folder) return result.error;
    setFolderDialog(null);
    return null;
  };

  const stopCopying = async () => {
    const ok = await confirm({
      title: 'Stop copying to this folder?',
      message: 'New backups stay on this computer only. The copies already in the folder are kept.',
      confirmLabel: 'Stop copying',
    });
    if (ok) await act('folder', 'Couldn’t stop copying', async () => { await window.meetmind.backup.removeFolder(); return { success: true }; });
  };

  const deleteAll = async () => {
    if (!status) return;
    const ok = await confirm({
      title: 'Delete all automatic backups?',
      message: `${plural(status.backups.length, 'backup')} on this computer${folder ? ', and the copies MeetMind made in your folder,' : ''} will be deleted. Your meetings and the backup files you saved yourself stay. This can’t be undone.`,
      confirmLabel: 'Delete backups',
      destructive: true,
    });
    if (!ok) return;
    const result = await act('delete', 'Couldn’t delete the backups', () => window.meetmind.backup.deleteAuto());
    if (result?.folderFailed) addToast('Deleted here, but the copies in your folder couldn’t be reached.', 'warning');
    else if (result) addToast('Deleted the automatic backups.', 'success');
  };

  const open = async (id: string | null) => {
    setOpening(id ?? 'file');
    try {
      const result = id ? await window.meetmind.backup.openAuto(id) : await window.meetmind.backup.choose();
      if (result.success) {
        setChoosing(false);
        setOpened(result);
      } else if (!result.cancelled) addToast(result.error, 'error');
    } catch (err) {
      addToast(`Couldn’t open the backup: ${errorMessage(err) || 'unknown error'}`, 'error');
    } finally {
      setOpening(null);
    }
  };

  const handleCreated = ({ name, bytes }: { name: string; bytes: number }) => {
    setCreating(false);
    addToast(`Saved ${name} (${formatBytes(bytes)}).`, 'success', { label: 'Show file', onClick: () => window.meetmind.backup.reveal() });
  };

  const handleRestored = (result: RestoreResult) => {
    setOpened(null);
    addToast(restoreToast(result), 'success');
    if (result.settings || result.keys > 0) onSettingsRestored();
  };

  const icon = (kind: Busy, Icon: typeof Archive) => (busy === kind
    ? <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />
    : <Icon size={14} strokeWidth={1.75} aria-hidden="true" />);

  return (
    <SettingsGroup
      title="Backup"
      description="MeetMind backs up your meetings, transcripts, notes and settings by itself, without the recordings."
      icon={<Archive size={20} strokeWidth={1.75} className="text-ink" />}
    >
      {/* ── Status ─────────────────────────────────────────────────────── */}
      <div aria-live="polite">
        <p className="flex items-center gap-8 text-body-sm font-medium text-ink tabular">
          {last && <StatusDot tone={status?.problem ? 'error' : frequency === 'off' ? 'neutral' : 'ok'} />}
          {last ? `Last backup: ${backupTime(last.createdAt)}` : 'No backup yet'}
        </p>
        <p className="text-caption text-graphite mt-4 tabular">
          {last
            ? `${plural(last.meetings, 'meeting')}. ${plural(status?.backups.length ?? 0, 'backup')} on this computer.`
            : noMeetings ? 'There are no meetings to back up yet.' : frequency === 'off' ? 'Automatic backups are off.' : 'The first one is made soon.'}
        </p>
        {status?.problem && <Problem>{`The last backup failed. ${status.problem}`}</Problem>}
      </div>

      {/* ── Schedule ───────────────────────────────────────────────────── */}
      <div className="rule pt-24">
        <p className="text-body-sm font-medium text-ink">Back up automatically</p>
        <p className="text-caption text-graphite mt-4">
          {frequency === 'off'
            ? 'No new backups are made, and the ones you have are deleted when they get old.'
            : 'Only when something changed. MeetMind also backs up after an update and before a restore.'}
        </p>
        <div className="mt-16 overflow-x-auto">
          <SegmentedControl role="radiogroup" label="Back up automatically" options={FREQUENCY_OPTIONS} value={frequency} onChange={(value) => saveSetting('autoBackup', value)} />
        </div>
      </div>
      <div>
        <p className="text-body-sm font-medium text-ink">Keep backups for</p>
        <p className="text-caption text-graphite mt-4">
          One a day for the last week, then one a week. Meetings you delete stay in backups until those are gone.
        </p>
        <div className="mt-16 overflow-x-auto">
          <SegmentedControl role="radiogroup" label="Keep backups for" options={KEEP_OPTIONS} value={keepDays} onChange={(value) => saveSetting('autoBackupKeepDays', value)} />
        </div>
      </div>

      {/* ── Second copy ────────────────────────────────────────────────── */}
      <div className="rule pt-24">
        <p className="text-body-sm font-medium text-ink">Second copy</p>
        <p className="text-caption text-graphite mt-4">
          {folder
            ? 'Each backup is also copied to this folder.'
            : 'Backups on this computer don’t help if it is lost or breaks. Pick a folder that syncs, such as OneDrive, Google Drive or iCloud Drive, or a USB drive.'}
        </p>
        {folder && (
          <>
            <p className="font-mono text-caption text-graphite truncate mt-8" title={folder.path}>{folder.path}</p>
            <p className="text-caption text-graphite mt-4 tabular">
              {`${folder.copiedAt ? `Last copy: ${backupTime(folder.copiedAt)}` : 'No copy yet'}. ${folder.hasPassword ? 'Protected with a password' : 'Not protected with a password'}.`}
            </p>
            {folder.problem && <Problem>{`${folder.problem} MeetMind keeps trying, and still backs up here.`}</Problem>}
          </>
        )}
        <div className="flex flex-wrap items-center gap-8 mt-16">
          <button type="button" onClick={chooseFolder} disabled={!!busy} className="btn-ghost btn-sm">
            {icon('folder', FolderPlus)}
            {folder ? 'Change folder…' : 'Choose a folder…'}
          </button>
          {folder && (
            <>
              <button type="button" onClick={() => setFolderDialog({ path: folder.path, changing: true })} disabled={!!busy} className="btn-ghost btn-sm">
                {folder.hasPassword ? 'Change password…' : 'Set a password…'}
              </button>
              <button type="button" onClick={stopCopying} disabled={!!busy} className="btn-quiet btn-sm">Stop copying</button>
            </>
          )}
        </div>
      </div>

      {/* ── By hand ────────────────────────────────────────────────────── */}
      <div className="rule pt-24 flex flex-wrap items-center gap-8">
        <button type="button" onClick={backUpNow} disabled={noMeetings || !!busy} className="btn-ghost btn-sm">
          {icon('run', RefreshCw)}
          Back up now
        </button>
        <button type="button" onClick={() => (status?.backups.length ? setChoosing(true) : open(null))} disabled={!!opening} className="btn-ghost btn-sm">
          <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" />
          Restore…
        </button>
        <button type="button" onClick={() => setCreating(true)} disabled={noMeetings} className="btn-ghost btn-sm" title="One file, with recordings if you want, to keep or move to another computer">
          <Download size={14} strokeWidth={1.75} aria-hidden="true" />
          Save a copy…
        </button>
        <button type="button" onClick={deleteAll} disabled={!last || !!busy} className="btn-ghost btn-sm">
          {icon('delete', Trash2)}
          Delete automatic backups
        </button>
      </div>

      {creating && info && <CreateBackupDialog info={info} onClose={() => setCreating(false)} onDone={handleCreated} />}
      {choosing && status && (
        <ChooseBackupDialog backups={status.backups} opening={opening} onPick={open} onChooseFile={() => open(null)} onClose={() => setChoosing(false)} />
      )}
      {opened && <RestoreBackupDialog opened={opened} onClose={() => setOpened(null)} onDone={handleRestored} />}
      {folderDialog && (
        <FolderPasswordDialog folder={folderDialog.path} changing={folderDialog.changing} hasPassword={folder?.hasPassword} onSave={saveFolder} onClose={() => setFolderDialog(null)} />
      )}
    </SettingsGroup>
  );
}
