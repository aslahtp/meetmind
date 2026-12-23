// Pausing a recording: how much has been recorded, where it was paused, and when to remind the user
// that it still is. Pure rules (no Electron imports); main.ts owns the state.

import type { RecordingClock, RecordingPause } from '../shared';

const FIRST_REMINDER_MS = 5 * 60 * 1000;
const NEXT_REMINDER_MS = 10 * 60 * 1000;
const MIN_PAUSE_SECONDS = 1;   // a shorter one is a double click, not worth a mark

function newClock(now = Date.now()): RecordingClock {
  return { startedAt: now, pausedAt: null, pausedMs: 0 };
}

/** Recorded time so far: paused time doesn't count. */
function recordedMs(clock: RecordingClock, now = Date.now()) {
  return Math.max(0, (clock.pausedAt ?? now) - clock.startedAt - clock.pausedMs);
}

function pauseClock(clock: RecordingClock, now = Date.now()): RecordingClock {
  return clock.pausedAt === null ? { ...clock, pausedAt: now } : clock;
}

function resumeClock(clock: RecordingClock, now = Date.now()): RecordingClock {
  if (clock.pausedAt === null) return clock;
  return { ...clock, pausedAt: null, pausedMs: clock.pausedMs + Math.max(0, now - clock.pausedAt) };
}

/** The pause list once the clock pauses. Its length stays unknown (null) until it resumes or stops. */
function openPause(pauses: RecordingPause[], clock: RecordingClock): RecordingPause[] {
  return [...pauses, { at: Math.round(recordedMs(clock) / 100) / 10, seconds: null }];
}

/** The pause list once a pause of `ms` ends. */
function closePause(pauses: RecordingPause[], ms: number): RecordingPause[] {
  const last = pauses.at(-1);
  if (!last || last.seconds !== null) return pauses;
  const seconds = Math.round(ms / 1000);
  const rest = pauses.slice(0, -1);
  return seconds < MIN_PAUSE_SECONDS ? rest : [...rest, { ...last, seconds }];
}

/** Calls `remind(pausedMs)` after 5 minutes paused, then every 10, until stopped. */
function createPauseReminder(remind: (pausedMs: number) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = (pausedAt: number, delay: number) => {
    timer = setTimeout(() => {
      schedule(pausedAt, NEXT_REMINDER_MS);
      remind(Date.now() - pausedAt);
    }, delay);
  };
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    start: (pausedAt = Date.now()) => { stop(); schedule(pausedAt, FIRST_REMINDER_MS); },
    stop,
  };
}

export { newClock, recordedMs, pauseClock, resumeClock, openPause, closePause, createPauseReminder };
