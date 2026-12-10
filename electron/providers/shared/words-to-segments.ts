// Turns word-level speech-to-text output into MeetMind transcript segments.

/** One recognised word (or punctuation mark) with its timing in seconds. */
export interface TimedWord {
  text: string;
  start: number;
  end: number;
  /** Raw speaker label from the API (number, letter or id), if diarized. */
  speaker?: string | number | null;
  /** Punctuation attaches to the previous word without a space. */
  punctuation?: boolean;
}

export interface TimedSegment {
  speaker: string;
  text: string;
  startTime: number;
  endTime: number;
  [key: string]: unknown;
}

/**
 * "Speaker N" for a raw label. Labels are numbered in order of first appearance, so
 * `speaker_0`, `S1`, `3` or `"A"` all become readable and stable within one transcript.
 */
function createSpeakerNamer() {
  const names = new Map<string, string>();
  return (raw: unknown) => {
    const key = raw == null || raw === '' ? '' : String(raw).trim();
    if (!key) return 'Speaker 1';
    let name = names.get(key);
    if (!name) {
      name = `Speaker ${names.size + 1}`;
      names.set(key, name);
    }
    return name;
  };
}

/**
 * Group words into segments, starting a new one when the speaker changes, after a pause
 * longer than `maxGapSeconds`, or once a segment passes `maxSegmentSeconds` and a sentence ends.
 */
function wordsToSegments(
  words: TimedWord[],
  { maxGapSeconds = 1.5, maxSegmentSeconds = 30, nameSpeaker = createSpeakerNamer() }:
    { maxGapSeconds?: number; maxSegmentSeconds?: number; nameSpeaker?: (raw: unknown) => string } = {}
): TimedSegment[] {
  const segments: TimedSegment[] = [];
  let current: TimedSegment | null = null;
  let lastRaw: unknown;

  for (const w of words) {
    const text = String(w.text ?? '').trim();
    if (!text) continue;
    if (w.punctuation && current) {
      current.text += text;
      current.endTime = Math.max(current.endTime, w.end || current.endTime);
      continue;
    }
    const speakerChanged = current && String(w.speaker ?? '') !== String(lastRaw ?? '');
    const gap = current ? w.start - current.endTime : 0;
    const longAndSentenceEnded = current && current.endTime - current.startTime > maxSegmentSeconds && /[.!?।]$/.test(current.text);
    if (!current || speakerChanged || gap > maxGapSeconds || longAndSentenceEnded) {
      if (current) segments.push(current);
      current = { speaker: nameSpeaker(w.speaker), text, startTime: w.start, endTime: w.end };
      lastRaw = w.speaker;
    } else {
      current.text += ` ${text}`;
      current.endTime = Math.max(current.endTime, w.end);
    }
  }
  if (current) segments.push(current);
  return segments;
}

export { wordsToSegments, createSpeakerNamer };
