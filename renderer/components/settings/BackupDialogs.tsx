import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { BackupInfo, BackupPreview, OpenedBackup, RestoreResult } from '@shared';
import { Dialog, PasswordField, ProgressBar, StatusDot, Switch } from '../ui/index';
import { RowList, SettingRow } from './SettingsParts';
import { describeAudio, describeBackup, passwordProblem } from '../../lib/backup';
import { errorMessage } from '../../lib/errors';
import { plural } from '../../lib/format';
import { retentionPeriod } from '../../lib/storage';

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
      title="Back up MeetMind"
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
    }
  });

  const restore = () => run(async () => {
    const result = await window.meetmind.backup.restore({ settings: settings && !!preview?.hasSettings });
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

  const { newMeetings, audioFiles, retentionDays, hasSettings, hasKeys } = preview;
  const nothingToDo = newMeetings === 0 && !(settings && hasSettings);
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!running}
      title="Restore backup"
      description="Adds the meetings that aren’t on this computer. The ones already here are never changed or deleted."
      footer={
        <Footer
          running={running}
          onClose={onClose}
          form="restore-backup"
          label={newMeetings > 0 ? `Add ${plural(newMeetings, 'meeting')}` : 'Restore settings'}
          runningLabel="Restoring…"
          disabled={nothingToDo}
        />
      }
    >
      <form id="restore-backup" onSubmit={(e) => { e.preventDefault(); if (!nothingToDo) restore(); }}>
        <p className="font-mono text-caption text-graphite truncate mb-16" title={opened.name}>{opened.name}</p>
        <dl className="divide-y divide-graphite/40 border-y border-graphite/40">
          {describeBackup(preview).map(({ label, value }) => (
            <div key={label} className="flex items-baseline justify-between gap-24 py-8">
              <dt className="text-body-sm text-graphite">{label}</dt>
              <dd className="text-body-sm text-ink tabular text-right">{value}</dd>
            </div>
          ))}
        </dl>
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
      </form>
      {newMeetings === 0 && <Note>All meetings in this backup are already here.</Note>}
      {audioFiles > 0 && retentionDays > 0 && (
        <Note>{`This computer keeps recordings for ${retentionPeriod(retentionDays)}, so older audio from this backup is deleted when MeetMind next starts. To keep it, change “Keep recordings” first.`}</Note>
      )}
      {running && percent !== null && <div className="mt-24"><ProgressBar value={percent} label="Restore progress" /></div>}
      {error && <ErrorLine>{error}</ErrorLine>}
    </Dialog>
  );
}
