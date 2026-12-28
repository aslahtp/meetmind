// One backup or restore at a time, whoever starts it: Settings, the automatic backups or a restore.

import type { BackupOutcome } from '../shared';
import { errorMessage } from '../utils/errors';

type JobKind = 'backup' | 'restore' | 'automatic';

interface JobOptions {
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
}

interface BackupJobsDeps {
  /** Why a backup or restore can't run right now, or null. */
  blockedBy: () => string | null;
  sendProgress: (progress: { fraction: number }) => void;
  logger: { error(message: string, data?: unknown): void };
}

function createBackupJobs({ blockedBy, sendProgress, logger }: BackupJobsDeps) {
  let job: { kind: JobKind; abort: AbortController } | null = null;

  /** Why a job can't start right now, or null. */
  const reasonToWait = () => (job ? 'Another backup or restore is still running.' : blockedBy());

  /** Runs one job, answering with its result or what went wrong. */
  async function run<T extends object>(kind: JobKind, work: (options: JobOptions) => Promise<T>): Promise<BackupOutcome<T>> {
    const reason = reasonToWait();
    if (reason) return { success: false as const, error: reason };
    const current = { kind, abort: new AbortController() };
    job = current;
    let shown = -1;
    try {
      const result = await work({
        signal: current.abort.signal,
        onProgress: (fraction) => {
          const percent = Math.floor(fraction * 100);
          if (kind !== 'automatic' && percent !== shown) sendProgress({ fraction });
          shown = percent;
        },
      });
      return { success: true as const, ...result };
    } catch (err) {
      if (!current.abort.signal.aborted) logger.error(`The ${kind} ${kind === 'automatic' ? 'backup ' : ''}failed`, { error: errorMessage(err) });
      return { success: false as const, error: errorMessage(err), cancelled: current.abort.signal.aborted };
    } finally {
      job = null;
    }
  }

  return {
    run,
    reasonToWait,
    isRunning: () => job !== null,
    isRestoring: () => job?.kind === 'restore',
    cancel: () => job?.abort.abort(),
  };
}

export type BackupJobs = ReturnType<typeof createBackupJobs>;
export { createBackupJobs };
