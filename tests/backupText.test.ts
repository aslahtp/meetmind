import { describe, expect, it } from 'vitest';
import { describeAudio, describeBackup, passwordProblem, restoreToast } from '../renderer/lib/backup';
import type { BackupPreview } from '../electron/shared';

const preview: BackupPreview = {
  createdAt: '2026-12-20T12:00:00.000Z', appVersion: '4.25.0', meetings: 5, newMeetings: 3, audioFiles: 2, audioBytes: 2048,
  hasSettings: true, hasKeys: false, localMeetings: 2, retentionDays: 0,
};

describe('backup texts', () => {
  it('asks for a long enough password, typed the same twice', () => {
    expect(passwordProblem('short', 'short')).toContain('at least 8');
    expect(passwordProblem('long enough', 'long enougj')).toContain('don’t match');
    expect(passwordProblem('long enough', 'long enough')).toBeNull();
  });

  it('describes a backup', () => {
    expect(describeAudio({ audioFiles: 0, audioBytes: 0 })).toBe('No recordings saved');
    expect(describeAudio({ audioFiles: 1, audioBytes: 2048 })).toBe('1 recording, 2.0 KB');
    const values = describeBackup(preview).map((row) => row.value);
    expect(values.slice(1)).toEqual(['5 meetings, 2 already here', '2 recordings, 2.0 KB', 'Included, without API keys']);
    expect(describeBackup({ ...preview, createdAt: '', hasSettings: false })[0].value).toBe('Unknown date');
  });

  it('says what a restore did', () => {
    expect(restoreToast({ added: 1, audioFiles: 0, settings: false, keys: 0 })).toBe('Added 1 meeting.');
    expect(restoreToast({ added: 0, audioFiles: 0, settings: true, keys: 2 })).toBe('No meetings to add, restored settings, filled in missing keys and logins.');
  });
});
