// What to start with when the meetings file can't be used: the meetings of the newest automatic
// backup that opens, plus every recording no meeting in it belongs to. Settings aren't touched, and
// nothing is deleted. db/sessions.ts has already set the unusable file aside.

import fs from 'fs';
import path from 'path';
import type { RecoveryNotice, Session } from '../shared';
import type { Archive } from '../services/backup';
import type { AutoBackupService } from '../services/auto-backup';
import { isRecordingId } from '../services/storage-rules';
import { errorMessage } from '../utils/errors';
import type { DatabaseProblem } from './sessions';

interface RecoveryDeps {
  backups: Pick<AutoBackupService, 'list' | 'file'>;
  openBackup: (file: string) => Promise<Pick<Archive, 'meetings' | 'close'>>;
  recordingsDir: string;
  logger: { info(message: string, data?: unknown): void; warn(message: string, data?: unknown): void };
}

interface Recovery {
  meetings: Session[];
  /** What to tell the user; null on a first run, when there was nothing to lose. */
  notice: RecoveryNotice | null;
}

async function newestBackup({ backups, openBackup, logger }: RecoveryDeps) {
  const list = await backups.list().catch((err) => {
    logger.warn('Could not list the automatic backups', { error: errorMessage(err) });
    return [];
  });
  for (const { id, createdAt } of list) {
    try {
      const archive = await openBackup(backups.file(id));
      await archive.close();
      return { createdAt, meetings: archive.meetings };
    } catch (err) {
      logger.warn('An automatic backup could not be used for recovery', { id, error: errorMessage(err) });
    }
  }
  return null;
}

/** The files in the recordings folder by meeting id. */
function recordings({ recordingsDir, logger }: RecoveryDeps) {
  const found = new Map<string, { wav: string | null; startedAt: string; endedAt: string }>();
  try {
    for (const name of fs.readdirSync(recordingsDir)) {
      const { name: id, ext } = path.parse(name);
      if (!isRecordingId(id) || (ext !== '.wav' && ext !== '.webm')) continue;
      const file = path.join(recordingsDir, name);
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size === 0 || (ext === '.webm' && found.has(id))) continue;
      const started = stat.birthtimeMs > 0 && stat.birthtimeMs <= stat.mtimeMs ? stat.birthtime : stat.mtime;
      found.set(id, { wav: ext === '.wav' ? file : null, startedAt: started.toISOString(), endedAt: stat.mtime.toISOString() });
    }
  } catch (err) {
    logger.warn('Could not read the recordings folder', { error: errorMessage(err) });
  }
  return found;
}

/** A meeting for a recording whose own one is gone, ready to be transcribed. */
function recoveredMeeting(id: string, { wav, startedAt, endedAt }: { wav: string | null; startedAt: string; endedAt: string }): Session {
  return {
    id, title: 'Recovered recording', meeting_title: null, meeting_url: null, meeting_platform: null,
    started_at: startedAt, ended_at: endedAt, duration_seconds: null, audio_path: wav, transcript: [], notes: null,
    // A .webm was never finished; main.ts converts it and links it a little later in the start.
    notion_page_url: null, status: wav ? 'recorded' : 'recording', last_error: null, audio_deleted_at: null, source: null,
    calendar_event: null, pauses: [],
  };
}

async function recoverMeetings(problem: DatabaseProblem, deps: RecoveryDeps): Promise<Recovery> {
  const backup = await newestBackup(deps);
  const files = recordings(deps);
  if (problem.reason === 'missing' && !backup && files.size === 0) return { meetings: [], notice: null };

  const meetings = (backup?.meetings ?? []).map((meeting) => {
    const wav = files.get(meeting.id)?.wav;
    return wav ? { ...meeting, audio_path: wav, audio_deleted_at: null } : meeting;
  });
  const known = new Set(meetings.map((meeting) => meeting.id));
  const added = [...files].filter(([id]) => !known.has(id)).map(([id, file]) => recoveredMeeting(id, file));
  const notice: RecoveryNotice = {
    reason: problem.reason,
    backupFrom: backup?.createdAt ?? null,
    meetings: meetings.length,
    recordings: added.length,
    setAside: problem.setAside ? path.basename(problem.setAside) : null,
  };
  deps.logger.info('Recovered the meetings', notice);
  return { meetings: [...meetings, ...added], notice };
}

export { recoverMeetings };
