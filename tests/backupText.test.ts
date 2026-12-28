import { describe, expect, it } from 'vitest';
import { FREQUENCY_OPTIONS, KEEP_OPTIONS, backupTime, describeAudio, describeBackup, describeDifference, describeRecovery, passwordProblem, restoreLabel, restoreToast } from '../renderer/lib/backup';
import { FREQUENCIES, KEEP_DAYS } from '../electron/services/auto-backup-rules';
import type { BackupPreview, RecoveryNotice } from '../electron/shared';

const preview: BackupPreview = {
  createdAt: '2026-12-20T12:00:00.000Z', appVersion: '4.25.0', meetings: 5,
  missing: [{ id: 'a', title: 'A', startedAt: null, audioBytes: 0 }], changed: [{ id: 'b', title: 'B', startedAt: null, audioBytes: 0, differs: ['notes'] }],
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
    expect(values.slice(1)).toEqual(['5 meetings, 3 the same as here', 'Included, without API keys']);
    expect(describeBackup({ ...preview, createdAt: '', hasSettings: false })[0].value).toBe('Unknown date');
  });

  it('says what a restore does and did', () => {
    expect([restoreLabel(1, 0), restoreLabel(0, 2), restoreLabel(3, 2), restoreLabel(0, 0)]).toEqual(['Add 1 meeting', 'Replace 2 meetings', 'Add 3, replace 2', 'Restore settings']);
    const nothing = { added: 0, replaced: 0, audioFiles: 0, settings: false, keys: 0 };
    expect(restoreToast(nothing)).toBe('Nothing needed restoring.');
    expect(restoreToast({ ...nothing, added: 1 })).toBe('Added 1 meeting.');
    expect(restoreToast({ ...nothing, replaced: 1 })).toContain('Replaced 1 meeting. To undo it');
    expect(restoreToast({ ...nothing, settings: true, keys: 2 })).toBe('Restored settings, filled in missing keys and logins.');
    expect(describeDifference(['title', 'notes', 'transcript'])).toBe('Different title, notes and transcript');
    expect(describeDifference(['notes'])).toBe('Different notes');
  });

  it('offers the schedules the app knows', () => {
    expect(FREQUENCY_OPTIONS.map((o) => o.value)).toEqual(FREQUENCIES);
    expect(KEEP_OPTIONS.map((o) => o.value)).toEqual(KEEP_DAYS);
  });

  it('says when a backup was made', () => {
    const now = new Date(2026, 0, 2, 12);
    expect(backupTime(new Date(2026, 0, 2, 9, 5).toISOString(), now)).toBe('Today at 9:05 AM');
    expect(backupTime(new Date(2026, 0, 1, 23, 0).toISOString(), now)).toBe('Yesterday at 11:00 PM');
    expect(backupTime(new Date(2025, 11, 30, 9, 5).toISOString(), now)).toBe('Tue, Dec 30, 2025 at 9:05 AM');
  });

  it('explains a recovery', () => {
    const now = new Date(2026, 0, 2, 12);
    const notice: RecoveryNotice = { reason: 'damaged', backupFrom: new Date(2026, 0, 2, 9, 5).toISOString(), meetings: 4, recordings: 1, setAside: 'meetmind-damaged-x.db' };
    expect(describeRecovery(notice, now)).toEqual({
      title: 'Your meetings were recovered',
      lines: [
        'The file with your meetings was damaged, so MeetMind restored 4 meetings from the automatic backup made today at 9:05 AM.',
        'Changes made after that backup may be missing.',
        '1 recording without a meeting was added back as “Recovered recording”. You can transcribe it again.',
        'The old file was kept as meetmind-damaged-x.db.',
      ],
    });
    const none = describeRecovery({ ...notice, backupFrom: null, meetings: 0, recordings: 0, setAside: null }, now);
    expect(none.title).toContain('couldn’t be opened');
    expect(none.lines).toHaveLength(1);
  });
});
