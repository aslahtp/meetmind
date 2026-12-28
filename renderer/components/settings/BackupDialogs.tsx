import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { AutoBackup, BackupInfo, BackupPreview, OpenedBackup, RestoreResult } from '@shared';
import { Dialog, PasswordField, ProgressBar, StatusDot, Switch } from '../ui/index';
import { RowList, SettingRow } from './SettingsParts';
import { KIND_LABELS, backupTime, describeAudio, describeBackup, passwordProblem, restoreLabel } from '../../lib/backup';
import { errorMessage } from '../../lib/errors';
import { plural } from '../../lib/format';
import { retentionPeriod } from '../../lib/storage';
import RestorePicker, { missingIds } from './RestorePicker';

const ErrorLine = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-8 text-caption text-signal mt-16" role="alert">
    <StatusDot tone="error" className="mt-4" />
    {children}
  </p>
);

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-8 text-caption text-ink mt-16">
    <StatusDot tone="warning" className="mt-4" />
    <span>{children}</span>
  </p>
);

/** Percent done of the running backup or restore, or null before it reports any. */
function useProgress(running: boolean) {
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    if (!running) return undefined;
    setPercent(null);
    return window.meetmind.on('backup:progress', ({ fraction }) => setPercent(Math.round(fraction * 100)));
  }, [running]);
  return percent;
}

interface FooterProps {
  running: boolean;
  onClose: () => void;
  form: string;
  label: string;
  runningLabel: string;
  disabled?: boolean;
}

/** Cancel closes the dialog, or stops the work while it runs. */
function Footer({ running, onClose, form, label, runningLabel, disabled }: FooterProps) {
  return (
    <>
      <button type="button" onClick={() => (running ? window.meetmind.backup.cancel() : onClose())} className="btn-ghost btn-sm">Cancel</button>
      <button type="submit" form={form} disabled={running || disabled} className="btn-ink btn-sm">
        {running && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
        {running ? runningLabel : label}
      </button>
    </>
  );
}

interface CreateBackupDialogProps {
  info: BackupInfo;
  onClose: () => void;
  onDone: (result: { name: string; bytes: number }) => void;
}

/** What goes into the backup, and its password. Main then asks where to save it. */
export function CreateBackupDialog({ info, onClose, onDone }: CreateBackupDialogProps) {
  const [settings, setSettings] = useState(true);
  const [audio, setAudio] = useState(false);
  const [protect, setProtect] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const percent = useProgress(running);
  const problem = protect ? passwordProblem(password, repeat) : null;

  const submit = async () => {
    if (running || problem) return;
    setRunning(true);
    setError(null);
    try {
      const result = await window.meetmind.backup.create({ settings, audio, password: protect ? password : undefined });
      if (result.success) onDone(result);
      else if (!result.cancelled) setError(result.error);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!running}
      title="Save a backup file"
      description={`Saves ${plural(info.meetings, 'meeting')} with transcripts and notes to one file.`}
      footer={<Footer running={running} onClose={onClose} form="create-backup" label="Choose where to save" runningLabel="Backing up…" disabled={!!problem} />}
    >
      <form id="create-backup" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <fieldset disabled={running} className="min-w-0">
          <RowList>
            <SettingRow htmlFor="backup-settings" label="Settings" description="Providers, models, prompts and preferences.">
              <Switch id="backup-settings" label="Settings" checked={settings} onChange={setSettings} disabled={running} />
            </SettingRow>
            <SettingRow htmlFor="backup-audio" label="Audio recordings" description={`${describeAudio(info)}. Without them, restored meetings can’t be played or transcribed again.`}>
              <Switch id="backup-audio" label="Audio recordings" checked={audio} onChange={setAudio} disabled={running || info.audioFiles === 0} />
            </SettingRow>
            <SettingRow
              htmlFor="backup-protect"
              label="Protect with a password"
              description={settings ? 'Encrypts the file, so it can include your API keys and calendar logins too.' : 'Encrypts the file.'}
            >
              <Switch id="backup-protect" label="Protect with a password" checked={protect} onChange={setProtect} disabled={running} />
            </SettingRow>
          </RowList>
          {protect && (
            <div className="space-y-16 mt-16">
              <PasswordField label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              <PasswordField
                label="Repeat password"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
                autoComplete="new-password"
                hint={(password && repeat && problem) || 'Keep it safe. A backup can’t be opened without its password.'}
              />
            </div>
          )}
        </fieldset>
      </form>
      {!protect && (
        <Note>{`Without a password, anyone who has the file can read your meetings.${settings ? ' API keys and calendar logins are left out.' : ''}`}</Note>
      )}
      {protect && settings && info.lockedKeys > 0 && (
        <Note>{`${plural(info.lockedKeys, 'saved key')} can’t be read right now and will be missing. Unlock them in Settings › System first.`}</Note>
      )}
      {running && percent !== null && <div className="mt-24"><ProgressBar value={percent} label="Backup progress" /></div>}
      {error && <ErrorLine>{error}</ErrorLine>}
    </Dialog>
  );
}

interface FolderDialogProps {
  folder: string;
  /** Changing the password for a folder already in use. */
  hasPassword?: boolean;
  changing?: boolean;
  /** Saves the password (empty = none) and copies; resolves to what went wrong, or null. */
  onSave: (password: string) => Promise<string | null>;
  onClose: () => void;
}

/** The password for the copies in the chosen folder, which can be skipped. */
export function FolderPasswordDialog({ folder, hasPassword = false, changing = false, onSave, onClose }: FolderDialogProps) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = passwordProblem(password, repeat);

  const save = async (chosen: string) => {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      setError(await onSave(chosen));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!running}
      title={changing ? 'Password for the copies' : 'Protect the copies?'}
      description="Copies hold your full transcripts and notes. Without a password, anyone who can open the folder can read them."
      footer={
        <>
          {(!changing || hasPassword) && (
            <button type="button" onClick={() => save('')} disabled={running} className="btn-quiet btn-sm">
              {changing ? 'Remove the password' : 'Continue without a password'}
            </button>
          )}
          <button type="submit" form="folder-password" disabled={running || !!problem} className="btn-ink btn-sm">
            {running && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
            {running ? 'Copying…' : changing ? 'Save password' : 'Protect and copy'}
          </button>
        </>
      }
    >
      <form id="folder-password" onSubmit={(e) => { e.preventDefault(); if (!problem) save(password); }}>
        <p className="font-mono text-caption text-graphite truncate mb-16" title={folder}>{folder}</p>
        <fieldset disabled={running} className="min-w-0 space-y-16">
          <PasswordField label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          <PasswordField
            label="Repeat password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            autoComplete="new-password"
            hint={(password && repeat && problem) || 'Write it down. MeetMind remembers it on this computer only, and nobody can open the copies elsewhere without it.'}
          />
        </fieldset>
      </form>
      <Note>
        {changing
          ? 'This applies to new copies. The ones already in the folder stay as they are.'
          : 'API keys and calendar logins are included only when the copies have a password.'}
      </Note>
      {error && <ErrorLine>{error}</ErrorLine>}
    </Dialog>
  );
}

interface ChooseBackupDialogProps {
  backups: AutoBackup[];
  /** The one being opened, or 'file' while the file picker is up. */
  opening: string | null;
  onPick: (id: string) => void;
  onChooseFile: () => void;
  onClose: () => void;
}

/** The automatic backups on this computer, or a file from elsewhere. */
export function ChooseBackupDialog({ backups, opening, onPick, onChooseFile, onClose }: ChooseBackupDialogProps) {
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!opening}
      title="Restore meetings"
      description="Pick a backup to see what is in it. Nothing changes until you choose what to restore."
      footer={
        <button type="button" onClick={onChooseFile} disabled={!!opening} className="btn-ghost btn-sm">
          {opening === 'file' && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
          Choose a file…
        </button>
      }
    >
      <ul aria-label="Automatic backups" className="divide-y divide-graphite/40 border-y border-graphite/40">
        {backups.map(({ id, createdAt, meetings, kind }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onPick(id)}
              disabled={!!opening}
              className="w-full flex items-center justify-between gap-16 py-16 px-8 text-left hover:bg-ink/[0.04]"
            >
              <span className="min-w-0">
                <span className="block text-body-sm text-ink tabular">{backupTime(createdAt)}</span>
                {KIND_LABELS[kind] && <span className="block text-caption text-graphite">{KIND_LABELS[kind]}</span>}
              </span>
              <span className="flex items-center gap-8 flex-shrink-0 text-caption text-graphite tabular">
                {opening === id && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
                {plural(meetings, 'meeting')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

interface RestoreBackupDialogProps {
  opened: OpenedBackup;
  onClose: () => void;
  onDone: (result: RestoreResult) => void;
}

/** Asks for the password if there is one, then shows what the backup holds before restoring it. */
export function RestoreBackupDialog({ opened, onClose, onDone }: RestoreBackupDialogProps) {
  const [preview, setPreview] = useState<BackupPreview | null>(opened.needsPassword ? null : opened.preview);
  // Off by default where there is something to overwrite.
  const [settings, setSettings] = useState(() => !opened.needsPassword && opened.preview.localMeetings === 0);
  const [password, setPassword] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => missingIds(preview));
  const [confirming, setConfirming] = useState(false);
  const percent = useProgress(running && !!preview);
  const passwordRef = useRef<HTMLFormElement>(null);

  useEffect(() => () => { window.meetmind.backup.close(); }, []);
  useEffect(() => { if (!preview) passwordRef.current?.querySelector('input')?.focus(); }, [preview]);

  const run = async (work: () => Promise<void>) => {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const unlock = () => run(async () => {
    const result = await window.meetmind.backup.unlock(password);
    if (!result.success) setError(result.error);
    else if (!result.needsPassword) {
      setPreview(result.preview);
      setSettings(result.preview.localMeetings === 0);
      setChosen(missingIds(result.preview));
    }
  });

  const restore = () => run(async () => {
    const result = await window.meetmind.backup.restore({ ids: [...chosen], settings: settings && !!preview?.hasSettings });
    if (result.success) onDone(result);
    else if (!result.cancelled) setError(result.error);
  });

  if (!preview) {
    return (
      <Dialog
        open
        onClose={onClose}
        dismissible={!running}
        title="Backup password"
        description={`${opened.name} is encrypted.`}
        size="sm"
        footer={<Footer running={running} onClose={onClose} form="unlock-backup" label="Open backup" runningLabel="Opening…" disabled={!password} />}
      >
        <form id="unlock-backup" ref={passwordRef} onSubmit={(e) => { e.preventDefault(); if (password) unlock(); }}>
          <PasswordField label="Password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={running} />
        </form>
        {error && <ErrorLine>{error}</ErrorLine>}
      </Dialog>
    );
  }

  const { missing, changed, retentionDays, hasSettings, hasKeys } = preview;
  const added = missing.filter(({ id }) => chosen.has(id));
  const replaced = changed.filter(({ id }) => chosen.has(id));
  const label = restoreLabel(added.length, replaced.length);
  const nothingToDo = added.length + replaced.length === 0 && !(settings && hasSettings);

  const submit = () => {
    if (nothingToDo) return;
    if (replaced.length > 0 && !confirming) setConfirming(true);
    else restore();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!running}
      size="lg"
      title={confirming ? `Replace ${plural(replaced.length, 'meeting')}?` : 'Restore backup'}
      description={confirming
        ? 'The title, notes and transcript you have now are replaced by the ones in the backup. Recordings and Notion pages stay.'
        : 'Choose what to bring back. MeetMind backs up what you have now first, so you can undo this.'}
      footer={
        <>
          {confirming && !running
            ? <button type="button" onClick={() => setConfirming(false)} className="btn-ghost btn-sm">Back</button>
            : <button type="button" onClick={() => (running ? window.meetmind.backup.cancel() : onClose())} className="btn-ghost btn-sm">Cancel</button>}
          <button type="submit" form="restore-backup" disabled={running || nothingToDo} className="btn-ink btn-sm">
            {running && <Loader2 size={14} strokeWidth={2} className="spinner" aria-hidden="true" />}
            {running ? 'Restoring…' : label}
          </button>
        </>
      }
    >
      <form id="restore-backup" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {confirming ? (
          <ul aria-label="Meetings to replace" className="divide-y divide-graphite/40 border-y border-graphite/40">
            {replaced.map(({ id, title }) => <li key={id} className="py-8 text-body-sm text-ink truncate">{title}</li>)}
          </ul>
        ) : (
          <fieldset disabled={running} className="min-w-0">
            <p className="font-mono text-caption text-graphite truncate mb-16" title={opened.name}>{opened.name}</p>
            <dl className="divide-y divide-graphite/40 border-y border-graphite/40">
              {describeBackup(preview).map((row) => (
                <div key={row.label} className="flex items-baseline justify-between gap-24 py-8">
                  <dt className="text-body-sm text-graphite">{row.label}</dt>
                  <dd className="text-body-sm text-ink tabular text-right">{row.value}</dd>
                </div>
              ))}
            </dl>
            <RestorePicker missing={missing} changed={changed} chosen={chosen} onChange={setChosen} />
            {hasSettings && (
              <div className="mt-24">
                <SettingRow
                  htmlFor="restore-settings"
                  label="Also restore settings"
                  description={`Replaces your preferences on this computer.${hasKeys ? ' Keys you already have here are kept.' : ''}`}
                >
                  <Switch id="restore-settings" label="Also restore settings" checked={settings} onChange={setSettings} disabled={running} />
                </SettingRow>
              </div>
            )}
          </fieldset>
        )}
      </form>
      {missing.length + changed.length === 0 && <Note>All meetings in this backup are already here, with the same contents.</Note>}
      {!confirming && retentionDays > 0 && added.some(({ audioBytes }) => audioBytes > 0) && (
        <Note>{`This computer keeps recordings for ${retentionPeriod(retentionDays)}, so older audio from this backup is deleted when MeetMind next starts. To keep it, change “Keep recordings” first.`}</Note>
      )}
      {running && percent !== null && <div className="mt-24"><ProgressBar value={percent} label="Restore progress" /></div>}
      {error && <ErrorLine>{error}</ErrorLine>}
    </Dialog>
  );
}
