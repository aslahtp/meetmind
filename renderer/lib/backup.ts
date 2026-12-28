// Words for Settings › Storage › Backup.
import { formatBytes, formatDate, formatTime, isSameDay, plural } from './format';
import { retentionPeriod } from './storage';
import type { AutoBackupFrequency, AutoBackupKind, BackupInfo, BackupPreview, MeetingPart, RecoveryNotice, RestoreResult } from '@shared';

export const MIN_PASSWORD_LENGTH = 8;

/** What is wrong with the password typed twice, or null. An empty one means no password. */
export function passwordProblem(password: string, repeat: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  return password === repeat ? null : 'The passwords don’t match.';
}

/** "12 recordings, 1.4 GB" for the audio switch. */
export function describeAudio({ audioFiles, audioBytes }: Pick<BackupInfo, 'audioFiles' | 'audioBytes'>) {
  return audioFiles === 0 ? 'No recordings saved' : `${plural(audioFiles, 'recording')}, ${formatBytes(audioBytes)}`;
}

export const FREQUENCY_OPTIONS: Array<{ value: AutoBackupFrequency; label: string }> = [
  { value: 'meeting', label: 'After each meeting' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'off', label: 'Off' },
];

export const KEEP_OPTIONS = [30, 90, 365].map((days) => ({ value: days, label: retentionPeriod(days) }));

/** "Today at 9:05 AM", "Mon, Dec 28 at 9:05 AM". */
export function backupTime(iso: string, now = new Date()) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const day = isSameDay(iso, now) ? 'Today' : isSameDay(iso, yesterday) ? 'Yesterday' : formatDate(iso, { year: new Date(iso).getFullYear() !== now.getFullYear() });
  return `${day} at ${formatTime(iso)}`;
}

/** Why an automatic backup was made, when it wasn't just the schedule. */
export const KIND_LABELS: Record<AutoBackupKind, string | null> = {
  auto: null,
  now: 'Made by you',
  update: 'After an update',
  restore: 'Before a restore',
};

const PART_LABELS: Record<MeetingPart, string> = { title: 'title', notes: 'notes', transcript: 'transcript', details: 'details' };

/** "Different title and notes" */
export function describeDifference(parts: MeetingPart[]) {
  const words = parts.map((part) => PART_LABELS[part]);
  const last = words.pop();
  return `Different ${words.length > 0 ? `${words.join(', ')} and ${last}` : last}`;
}

/** The rows shown before restoring. */
export function describeBackup(preview: BackupPreview): Array<{ label: string; value: string }> {
  const { createdAt, meetings, missing, changed, hasSettings, hasKeys } = preview;
  const same = meetings - missing.length - changed.length;
  return [
    { label: 'Made on', value: createdAt ? backupTime(createdAt) : 'Unknown date' },
    { label: 'Meetings', value: same === 0 ? plural(meetings, 'meeting') : `${plural(meetings, 'meeting')}, ${same} the same as here` },
    { label: 'Settings', value: !hasSettings ? 'Not included' : hasKeys ? 'Included, with API keys' : 'Included, without API keys' },
  ];
}

/** The button that starts restoring. */
export function restoreLabel(added: number, replaced: number) {
  if (added > 0 && replaced > 0) return `Add ${added}, replace ${replaced}`;
  if (added > 0) return `Add ${plural(added, 'meeting')}`;
  if (replaced > 0) return `Replace ${plural(replaced, 'meeting')}`;
  return 'Restore settings';
}

export function restoreToast({ added, replaced, settings, keys }: RestoreResult) {
  const parts: string[] = [];
  if (added > 0) parts.push(`added ${plural(added, 'meeting')}`);
  if (replaced > 0) parts.push(`replaced ${plural(replaced, 'meeting')}`);
  if (settings) parts.push('restored settings');
  if (keys > 0) parts.push('filled in missing keys and logins');
  if (parts.length === 0) return 'Nothing needed restoring.';
  const text = parts.join(', ');
  return `${text[0].toUpperCase()}${text.slice(1)}.${replaced > 0 ? ' To undo it, restore the “Before a restore” backup.' : ''}`;
}

const REASONS: Record<RecoveryNotice['reason'], string> = {
  damaged: 'The file with your meetings was damaged',
  empty: 'The file with your meetings was empty',
  missing: 'The file with your meetings was missing',
};

/** What to tell the user after a recovery at startup. */
export function describeRecovery({ reason, backupFrom, meetings, recordings, setAside }: RecoveryNotice, now = new Date()) {
  const time = backupFrom ? backupTime(backupFrom, now).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase()) : null;
  const lines = [
    time
      ? `${REASONS[reason]}, so MeetMind restored ${plural(meetings, 'meeting')} from the automatic backup made ${/^(today|yesterday)/.test(time) ? '' : 'on '}${time}.`
      : `${REASONS[reason]}, and there was no automatic backup to restore. If you saved a backup yourself, you can restore it now.`,
  ];
  if (time) lines.push('Changes made after that backup may be missing.');
  if (recordings > 0) {
    lines.push(`${plural(recordings, 'recording')} without a meeting ${recordings === 1 ? 'was' : 'were'} added back as “Recovered recording”. You can transcribe ${recordings === 1 ? 'it' : 'them'} again.`);
  }
  if (setAside) lines.push(`The old file was kept as ${setAside}.`);
  return { title: backupFrom ? 'Your meetings were recovered' : 'Your meetings couldn’t be opened', lines };
}
