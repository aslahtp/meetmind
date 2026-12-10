// Shared chunk loop for speech-to-text APIs with an upload-size or duration limit (Groq,
// OpenAI, Mistral Voxtral): cut the WAV into overlapping windows, send each one, retry rate
// limits, shift each window's segments by its offset and merge the overlaps.

import type { ProviderDeps } from '../../shared';
import * as logger from './log';
import { sleep, type HttpError } from './http';
import { getWavDurationSeconds, extractWavChunkBuffer, planChunks, mergeTranscriptSegments } from './wav';

export interface ChunkSegment {
  speaker?: string;
  text: string;
  startTime: number;
  endTime: number;
  [key: string]: unknown;
}

export interface ChunkedTranscriptionOptions {
  wavPath: string;
  /** Name in logs and errors, e.g. "Groq". */
  label: string;
  chunkSeconds: number;
  overlapSeconds: number;
  /** Send one chunk; `index` and `count` describe its position. */
  request: (audio: Uint8Array<ArrayBuffer>, chunk: { start: number; end: number; index: number; count: number }) => Promise<unknown>;
  /** Map one chunk's response to segments, shifted by the chunk's `start` (seconds into the recording). */
  parse: (response: unknown, chunk: { start: number; end: number; index: number }) => ChunkSegment[];
  onProgress?: (fraction: number) => void;
  deps?: ProviderDeps;
  /** Retries per chunk on 429 (default 3). */
  maxRetries?: number;
}

async function transcribeInChunks(opts: ChunkedTranscriptionOptions): Promise<ChunkSegment[]> {
  const deps = opts.deps || {};
  const sleepImpl = deps.sleepImpl || sleep;
  const durationSeconds = deps.durationSeconds ?? getWavDurationSeconds(opts.wavPath);
  const chunks = planChunks(durationSeconds, opts.chunkSeconds, opts.overlapSeconds);
  const extract = deps.extractChunk || extractWavChunkBuffer;
  const maxRetries = opts.maxRetries ?? 3;

  logger.info(`${opts.label} STT`, { chunkCount: chunks.length, durationSeconds: Math.round(durationSeconds) });
  opts.onProgress?.(0);

  const groups: ChunkSegment[][] = [];
  for (let i = 0; i < chunks.length; i++) {
    const { start, end } = chunks[i];
    const audio = extract(opts.wavPath, start, end);
    let response: unknown;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await opts.request(audio, { start, end, index: i, count: chunks.length });
        break;
      } catch (thrown) {
        const err = thrown as HttpError;
        if (err.status === 429 && attempt < maxRetries) {
          const waitMs = err.retryAfterMs || 5000 * (attempt + 1);
          logger.warn(`${opts.label} rate limited, retrying`, { attempt: attempt + 1, waitMs });
          await sleepImpl(waitMs);
          continue;
        }
        throw err;
      }
    }
    groups.push(opts.parse(response, { start, end, index: i }));
    opts.onProgress?.((i + 1) / chunks.length);
  }

  return mergeTranscriptSegments(groups, opts.overlapSeconds);
}

export { transcribeInChunks };
