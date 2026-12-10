// Polling helper for speech-to-text APIs that run a transcription as an async job
// (create → poll status → fetch the result).

import { sleep } from './http';

export interface PollOptions {
  /** Delay between checks (default 3 s). */
  intervalMs?: number;
  /** Give up after this long (default 60 min). */
  timeoutMs?: number;
  /** Replaces the real sleep in unit tests. */
  sleepImpl?: (ms: number) => Promise<void>;
  /** Called after each pending check with the share of the timeout used so far (0–1). */
  onTick?: (fractionOfTimeout: number) => void;
  /** Name for the timeout error, e.g. "Speechmatics". */
  label?: string;
}

/**
 * Call `check` until it returns a value other than `undefined` (the job is done), or throws
 * (the job failed). Throws when `timeoutMs` passes first. Time is counted from the sleeps,
 * so a fake `sleepImpl` makes the timeout deterministic in tests.
 */
async function pollUntil<T>(check: () => Promise<T | undefined>, opts: PollOptions = {}): Promise<T> {
  const interval = opts.intervalMs ?? 3000;
  const timeout = opts.timeoutMs ?? 60 * 60 * 1000;
  const wait = opts.sleepImpl ?? sleep;
  let waited = 0;
  for (;;) {
    const result = await check();
    if (result !== undefined) return result;
    if (waited >= timeout) {
      throw new Error(`${opts.label || 'Transcription'} job did not finish within ${Math.round(timeout / 60000)} minutes`);
    }
    opts.onTick?.(Math.min(1, waited / timeout));
    await wait(interval);
    waited += interval;
  }
}

export { pollUntil };
