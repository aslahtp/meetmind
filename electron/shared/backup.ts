// Backup and restore (Settings › Storage). Sources: electron/services/backup.ts and backup-format.ts.

/** What a backup made now would hold. */
export interface BackupInfo {
  meetings: number;
  audioFiles: number;
  audioBytes: number;
  /** Saved keys the system won't decrypt, which would be missing from the backup. */
  lockedKeys: number;
}

export interface BackupOptions {
  audio: boolean;
  settings: boolean;
  /** Encrypts the whole file, which then includes API keys and calendar logins too. */
  password?: string;
}

/** A part of a meeting that restoring replaces. `details`: its pauses or calendar event. */
export type MeetingPart = 'title' | 'notes' | 'transcript' | 'details';

/** A meeting in a backup, for picking which ones to restore. */
export interface BackupMeeting {
  id: string;
  title: string;
  startedAt: string | null;
  /** Size of its audio in the backup; 0 when there is none. */
  audioBytes: number;
}

export interface RestoreOptions {
  /** The meetings to add or replace, by id. */
  ids: string[];
  settings: boolean;
}

/** What a backup holds that this computer doesn't. */
export interface BackupPreview {
  /** ISO time the backup was made. */
  createdAt: string;
  appVersion: string;
  meetings: number;
  /** Meetings that aren't on this computer, newest first. */
  missing: BackupMeeting[];
  /** Meetings that are here too, but not the same. Newest first. */
  changed: Array<BackupMeeting & { differs: MeetingPart[] }>;
  hasSettings: boolean;
  hasKeys: boolean;
  /** Meetings already on this computer. */
  localMeetings: number;
  /** This computer's "Keep recordings" period, which also applies to restored audio; 0 = forever. */
  retentionDays: number;
}

/** An opened backup: its preview, or a request for the password it needs first. */
export type OpenedBackup = { name: string } & ({ needsPassword: true } | { needsPassword: false; preview: BackupPreview });

export interface RestoreResult {
  added: number;
  /** Meetings that were here and now have the backup's title, notes and transcript. */
  replaced: number;
  audioFiles: number;
  settings: boolean;
  /** Keys and calendar lists filled in. */
  keys: number;
}

export interface BackupProgress {
  /** 0 to 1. */
  fraction: number;
}

// ── Automatic backups (electron/services/auto-backup.ts) ─────────────────────

export type AutoBackupFrequency = 'meeting' | 'daily' | 'weekly' | 'off';

/** On schedule, "Back up now", the first start of a new version, or just before restoring. */
export type AutoBackupKind = 'auto' | 'now' | 'update' | 'restore';

/** An automatic backup on this computer. */
export interface AutoBackup {
  /** Its file name. */
  id: string;
  createdAt: string;
  meetings: number;
  kind: AutoBackupKind;
}

export interface AutoBackupStatus {
  /** Newest first. */
  backups: AutoBackup[];
  /** Why the last automatic backup on this computer failed. */
  problem: string | null;
  /** The second copy in a folder the user chose; null when there is none. */
  folder: {
    path: string;
    /** ISO time of the last copy that reached it. */
    copiedAt: string | null;
    /** Why the latest copy hasn't. */
    problem: string | null;
    hasPassword: boolean;
  } | null;
}

/** What happened when the meetings file couldn't be used at startup (electron/db/recovery.ts). */
export interface RecoveryNotice {
  reason: 'missing' | 'empty' | 'damaged';
  /** ISO time of the automatic backup the meetings came from; null when there was none. */
  backupFrom: string | null;
  meetings: number;
  /** Recordings that had no meeting any more and were added back. */
  recordings: number;
  /** File name the unusable file was kept under, in the app's data folder. */
  setAside: string | null;
}
