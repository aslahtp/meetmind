// 4.27.1 was the first version to write the meetings file with Electron's own SQLite instead of
// sql.js. The file stays the same format, but as a precaution one exact copy from before is kept
// for 30 days, on every system.

import fs from 'fs';
import path from 'path';
import { errorMessage } from '../utils/errors';
import { renameWithRetries } from '../utils/atomic-file';

const NAME = 'meetmind-before-4.27.1.db';
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

interface SafetyCopyDeps {
  /** The folder with meetmind.db. */
  dir: string;
  /** When the copy was made or found not to be needed; kept after it is deleted, so it is made once. */
  madeAt: { get: () => string | undefined; set: (at: string) => void };
  logger: { info(message: string, data?: unknown): void; warn(message: string, data?: unknown): void };
  now?: () => Date;
}

/** At every start, before the meetings file is opened. Never throws: MeetMind starts without a copy too. */
export function keepSafetyCopy({ dir, madeAt, logger, now = () => new Date() }: SafetyCopyDeps) {
  const file = path.join(dir, 'meetmind.db');
  const copy = path.join(dir, NAME);
  try {
    const made = madeAt.get();
    if (made) {
      const age = now().getTime() - Date.parse(made);
      if (!(age < KEEP_MS) && fs.existsSync(copy)) {
        fs.rmSync(copy, { force: true });
        logger.info('Deleted the copy of the meetings file from before 4.27.1');
      }
      return;
    }
    if (fs.existsSync(file) && fs.statSync(file).size > 0) {
      const temporary = `${copy}.tmp`;
      fs.copyFileSync(file, temporary);
      renameWithRetries(temporary, copy);
      logger.info('Kept a copy of the meetings file from before 4.27.1', { copy });
    }
    madeAt.set(now().toISOString());
  } catch (err) {
    logger.warn('Could not keep a copy of the meetings file', { error: errorMessage(err) });
    try { fs.rmSync(`${copy}.tmp`, { force: true }); } catch { /* replaced at the next try */ }
  }
}

export function deleteSafetyCopy(dir: string) {
  fs.rmSync(path.join(dir, NAME), { force: true });
}
