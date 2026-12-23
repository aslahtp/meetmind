// Where a recording was paused, shown in its transcript. The paused part was never recorded, so
// without a mark the conversation just jumps. Pure; used for the notes prompt and Notion. The
// renderer can't import runtime code from electron/, so renderer/lib/pauses.ts does the same for the
// Transcript tab and the PDF; tests/recordingPause.test.ts checks that the two agree.

import type { RecordingPause } from '../shared';

/** A provider's segment times and the recording clock differ slightly. */
const TOLERANCE_SECONDS = 0.5;

type TranscriptItem<T> =
  | { type: 'segment'; segment: T }
  | { type: 'pause'; pause: RecordingPause };

/** Reads the saved list; anything malformed is dropped. */
function sanitizePauses(value: unknown): RecordingPause[] {
  if (!Array.isArray(value)) return [];
  const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  return value
    .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null && number((p as Record<string, unknown>).at))
    .map((p) => ({ at: p.at as number, seconds: number(p.seconds) ? p.seconds : null }))
    .sort((a, b) => a.at - b.at);
}

/** '20 sec', '4 min', '1 h 5 min'. */
function pauseLength(seconds: number) {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** 'Paused for 4 min', or 'Recording paused' when the app closed before the pause ended. */
function pauseLabel(pause: RecordingPause) {
  return pause.seconds === null ? 'Recording paused' : `Paused for ${pauseLength(pause.seconds)}`;
}

/** One line for all pauses, for a transcript whose segments have no times. */
function pauseSummary(pauses: RecordingPause[]) {
  const total = pauses.reduce((sum, p) => sum + (p.seconds ?? 0), 0);
  const count = pauses.length === 1 ? 'once' : `${pauses.length} times`;
  return `Recording paused ${count}${total > 0 ? `, for ${pauseLength(total)}${pauses.length > 1 ? ' in total' : ''}` : ''}`;
}

/** `startTime` (seconds) is written by the STT providers; TranscriptSegment leaves it open. */
function startOf(segment: object) {
  const start = 'startTime' in segment ? Number(segment.startTime) : 0;
  return Number.isFinite(start) ? start : 0;
}

/**
 * The transcript with each pause at its place. When no segment says when it was spoken the places
 * are unknown: `summary` is then the one line to show above it, and there are no pause items.
 */
function placePauses<T extends object>(
  segments: T[],
  pauses: RecordingPause[] | null | undefined,
): { items: TranscriptItem<T>[]; summary: string | null } {
  const items: TranscriptItem<T>[] = segments.map((segment) => ({ type: 'segment', segment }));
  if (!pauses?.length) return { items, summary: null };
  if (!segments.some((s) => startOf(s) > 0)) return { items, summary: pauseSummary(pauses) };

  const placed: TranscriptItem<T>[] = [];
  let next = 0;
  for (const item of items) {
    while (item.type === 'segment' && next < pauses.length && startOf(item.segment) >= pauses[next].at - TOLERANCE_SECONDS) {
      placed.push({ type: 'pause', pause: pauses[next++] });
    }
    placed.push(item);
  }
  while (next < pauses.length) placed.push({ type: 'pause', pause: pauses[next++] });
  return { items: placed, summary: null };
}

export type { TranscriptItem };
export { sanitizePauses, pauseLength, pauseLabel, pauseSummary, placePauses };
