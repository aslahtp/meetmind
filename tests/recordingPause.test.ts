import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePause, createPauseReminder, newClock, openPause, pauseClock, recordedMs, resumeClock } from '../electron/services/recording-pause';
import { buildUserPrompt, transcriptToText } from '../electron/services/notes-normalize';
import * as main from '../electron/services/transcript-pauses';
import * as renderer from '../renderer/lib/pauses';
import type { RecordingClock, RecordingPause } from '../electron/shared';

const T0 = 1_000_000;

describe('recording clock', () => {
  it('counts recorded time only', () => {
    let clock = newClock(T0);
    expect(recordedMs(clock, T0 + 10_000)).toBe(10_000);
    clock = pauseClock(clock, T0 + 10_000);
    expect(recordedMs(clock, T0 + 60_000)).toBe(10_000);
    clock = resumeClock(clock, T0 + 60_000);
    expect(recordedMs(clock, T0 + 65_000)).toBe(15_000);
    clock = resumeClock(pauseClock(clock, T0 + 65_000), T0 + 66_000);
    expect(recordedMs(clock, T0 + 70_000)).toBe(19_000);
  });

  it('ignores a second pause or resume', () => {
    const paused = pauseClock(newClock(T0), T0 + 5000);
    expect(pauseClock(paused, T0 + 9000)).toEqual(paused);
    const running = resumeClock(paused, T0 + 9000);
    expect(resumeClock(running, T0 + 20_000)).toEqual(running);
  });

  it('never goes negative when the system clock moves back', () => {
    expect(recordedMs(newClock(T0), T0 - 5000)).toBe(0);
    expect(resumeClock(pauseClock(newClock(T0), T0 + 5000), T0).pausedMs).toBe(0);
  });
});

describe('pause list', () => {
  const pausedAt = (seconds: number) => pauseClock(newClock(T0), T0 + seconds * 1000);

  it('records where a pause began and how long it lasted', () => {
    const open = openPause([], pausedAt(12.34));
    expect(open).toEqual([{ at: 12.3, seconds: null }]);
    expect(closePause(open, 240_400)).toEqual([{ at: 12.3, seconds: 240 }]);
  });

  it('drops a pause too short to matter and leaves finished ones alone', () => {
    const first: RecordingPause[] = [{ at: 3, seconds: 60 }];
    expect(closePause(openPause(first, pausedAt(9)), 300)).toEqual(first);
    expect(closePause(first, 5000)).toEqual(first);
    expect(closePause([], 5000)).toEqual([]);
  });
});

describe('pause reminder', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const minutes = (n: number) => n * 60_000;

  it('reminds after 5 minutes, then every 10', () => {
    const remind = vi.fn();
    createPauseReminder(remind).start();
    vi.advanceTimersByTime(minutes(5) - 1);
    expect(remind).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    vi.advanceTimersByTime(minutes(20));
    expect(remind.mock.calls.map(([ms]) => ms / 60_000)).toEqual([5, 15, 25]);
  });

  it('stops when the recording resumes, and starts again from 5 minutes', () => {
    const remind = vi.fn();
    const reminder = createPauseReminder(remind);
    reminder.start();
    vi.advanceTimersByTime(minutes(4));
    reminder.stop();
    vi.advanceTimersByTime(minutes(60));
    expect(remind).not.toHaveBeenCalled();
    reminder.start();
    vi.advanceTimersByTime(minutes(5));
    expect(remind).toHaveBeenCalledTimes(1);
  });
});

describe('sanitizePauses', () => {
  it('keeps valid pauses in order and drops the rest', () => {
    expect(main.sanitizePauses([
      { at: 20, seconds: 5 }, { at: 3, seconds: 'x' }, { at: -1, seconds: 5 }, { seconds: 5 }, null, 'x', { at: NaN, seconds: 1 },
    ])).toEqual([{ at: 3, seconds: null }, { at: 20, seconds: 5 }]);
    expect(main.sanitizePauses(null)).toEqual([]);
    expect(main.sanitizePauses({ at: 1 })).toEqual([]);
  });
});

// Main and the renderer each have a copy: run the same cases on both.
describe.each([['main', main], ['renderer', renderer]])('pause marks (%s)', (_name, { placePauses, pauseLabel }) => {
  const seg = (startTime: number | undefined, text: string) => ({ startTime, text });
  const shape = (segments: ReturnType<typeof seg>[], pauses: RecordingPause[] | null | undefined) => {
    const { items, summary } = placePauses(segments, pauses);
    return { order: items.map((i) => (i.type === 'pause' ? pauseLabel(i.pause) : i.segment.text)), summary };
  };

  it('puts each pause between what was said before and after it', () => {
    expect(shape([seg(0, 'a'), seg(9, 'b'), seg(10, 'c'), seg(30, 'd')], [{ at: 10, seconds: 240 }, { at: 29.7, seconds: 20 }])).toEqual({
      order: ['a', 'b', 'Paused for 4 min', 'c', 'Paused for 20 sec', 'd'], summary: null,
    });
  });

  it('allows for a provider timing the first words slightly early', () => {
    expect(shape([seg(0, 'a'), seg(9.6, 'b')], [{ at: 10, seconds: 60 }]).order).toEqual(['a', 'Paused for 1 min', 'b']);
  });

  it('puts a pause nobody spoke after at the end', () => {
    expect(shape([seg(0, 'a'), seg(5, 'b')], [{ at: 8, seconds: 90 }]).order).toEqual(['a', 'b', 'Paused for 2 min']);
  });

  it('gives one line for a transcript without times', () => {
    const pauses = [{ at: 5, seconds: 120 }, { at: 8, seconds: 60 }];
    expect(shape([seg(undefined, 'a'), seg(undefined, 'b')], pauses)).toEqual({ order: ['a', 'b'], summary: 'Recording paused 2 times, for 3 min in total' });
    expect(shape([seg(0, 'everything')], [{ at: 5, seconds: 120 }]).summary).toBe('Recording paused once, for 2 min');
  });

  it('leaves a recording that was never paused alone', () => {
    expect(shape([seg(0, 'a'), seg(5, 'b')], [])).toEqual({ order: ['a', 'b'], summary: null });
    expect(shape([seg(0, 'a')], undefined)).toEqual({ order: ['a'], summary: null });
  });

  it('writes lengths for people', () => {
    const label = (seconds: number | null) => pauseLabel({ at: 0, seconds });
    expect([1, 59, 60, 89, 3600, 3900, null].map(label)).toEqual([
      'Paused for 1 sec', 'Paused for 59 sec', 'Paused for 1 min', 'Paused for 1 min', 'Paused for 1 h', 'Paused for 1 h 5 min', 'Recording paused',
    ]);
  });
});

it('main and the renderer count recorded time the same way', () => {
  const clocks: RecordingClock[] = [newClock(T0), pauseClock(newClock(T0), T0 + 5000), { startedAt: T0, pausedAt: null, pausedMs: 4000 }];
  for (const clock of clocks) expect(renderer.recordedMs(clock, T0 + 9000)).toBe(recordedMs(clock, T0 + 9000));
});

describe('the notes prompt', () => {
  const transcript = [{ startTime: 0, speaker: 'Asha', text: 'Budget first.' }, { startTime: 12, speaker: 'Mira', text: 'Now hiring.' }];

  it('marks each pause in the transcript', () => {
    expect(transcriptToText(transcript, [{ at: 10, seconds: 240 }])).toBe(
      '[00:00] Asha: Budget first.\n[Recording paused for 4 min]\n[00:12] Mira: Now hiring.',
    );
    expect(transcriptToText(transcript, [{ at: 20, seconds: null }])).toMatch(/hiring\.\n\[Recording paused\]$/);
    expect(transcriptToText([{ speaker: 'Asha', text: 'All of it.' }], [{ at: 5, seconds: 60 }])).toBe(
      '[Recording paused once, for 1 min]\n[00:00] Asha: All of it.',
    );
  });

  it('is unchanged when the recording was never paused', () => {
    expect(transcriptToText(transcript, [])).toBe(transcriptToText(transcript));
    expect(buildUserPrompt('t', true, 'Weekly', '', false)).toBe(buildUserPrompt('t', true, 'Weekly'));
  });

  it('tells the model not to fill the gap', () => {
    expect(buildUserPrompt('t', false, '', '', true)).toMatch(/paused during the meeting.*do not guess it/);
  });
});
