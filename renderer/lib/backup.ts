// Words for Settings › Storage › Backup.
import { formatBytes, formatDate, plural } from './format';
import type { BackupInfo, BackupPreview, RestoreResult } from '@shared';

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

/** The rows shown before restoring. */
export function describeBackup(preview: BackupPreview): Array<{ label: string; value: string }> {
  const { createdAt, meetings, newMeetings, audioFiles, audioBytes, hasSettings, hasKeys } = preview;
  const known = meetings - newMeetings;
  return [
    { label: 'Made on', value: createdAt ? formatDate(createdAt) : 'Unknown date' },
    { label: 'Meetings', value: known === 0 ? plural(meetings, 'meeting') : `${plural(meetings, 'meeting')}, ${known} already here` },
    { label: 'Audio to add', value: audioFiles === 0 ? 'None' : `${plural(audioFiles, 'recording')}, ${formatBytes(audioBytes)}` },
    { label: 'Settings', value: !hasSettings ? 'Not included' : hasKeys ? 'Included, with API keys' : 'Included, without API keys' },
  ];
}

export function restoreToast({ added, settings, keys }: RestoreResult) {
  const parts = [added === 0 ? 'No meetings to add' : `Added ${plural(added, 'meeting')}`];
  if (settings) parts.push('restored settings');
  if (keys > 0) parts.push('filled in missing keys and logins');
  return `${parts.join(', ')}.`;
}
