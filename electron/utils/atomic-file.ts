// Replaces a file in one step: the new contents go to a temporary file next to it, reach the disk,
// and are then renamed over the old one. A crash or power cut leaves the old file or the new one,
// never half of either.

import fs from 'fs';
import { errorCode } from './errors';

// Antivirus and sync tools on Windows can hold a file open for a moment after it changes.
const RETRY_DELAYS_MS = [10, 20, 50, 100, 200];
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export function renameWithRetries(from: string, to: string) {
  for (const delay of [...RETRY_DELAYS_MS, null]) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (delay === null || !BUSY.has(errorCode(err) ?? '')) throw err;
      pause(delay);
    }
  }
}

/** Throws, leaving the old file as it was, when the new one can't be written. */
export function writeFileAtomic(file: string, data: Uint8Array | string) {
  let target = file;
  try { target = fs.realpathSync(file); } catch { /* a new file */ }   // keeps a symlink a symlink
  const temporary = `${target}.tmp`;
  try {
    fs.writeFileSync(temporary, data, { flush: true });
    renameWithRetries(temporary, target);
  } catch (err) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* overwritten by the next write */ }
    throw err;
  }
}
