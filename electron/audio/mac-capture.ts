// How the macOS display-media handler supplies the video source that getDisplayMedia() requires
// alongside loopback (system) audio. Electron's macOS loopback is new (CoreAudio Tap, Electron
// 39+, macOS 14.2+) and its behaviour differs by source, so MeetMind supports three, testable
// from Settings › System › "Test system audio", and saved as config.macCaptureStrategy:
//
//   screen — a screen from desktopCapturer, auto-approved. The documented approach; needs the
//            Screen & System Audio Recording permission.
//   frame  — MeetMind's own window frame as the video. May avoid the Screen Recording prompt
//            (untested on real hardware).
//   picker — the macOS system picker; the user chooses each time.
//
// When the chosen source gives no system audio, a recording tries the other automatic one, then the
// microphone alone (macCaptureAttempts).
//
// Pure: no electron import.

import type { MacCaptureStrategy } from '../shared/config';

const MAC_CAPTURE_STRATEGIES: readonly MacCaptureStrategy[] = ['screen', 'frame', 'picker'];
const DEFAULT_MAC_CAPTURE_STRATEGY: MacCaptureStrategy = 'screen';

function normalizeMacCaptureStrategy(value: unknown): MacCaptureStrategy {
  return MAC_CAPTURE_STRATEGIES.includes(value as MacCaptureStrategy) ? (value as MacCaptureStrategy) : DEFAULT_MAC_CAPTURE_STRATEGY;
}

/** One try at starting a recording. */
interface MacCaptureAttempt {
  strategy: MacCaptureStrategy;
  /** Don't ask for system audio at all. */
  microphoneOnly: boolean;
  /** How long the capture page may take to open its streams. */
  timeoutMs: number;
}

const FIRST_TIMEOUT_MS = 60_000;   // macOS may show permission prompts, which the user has to answer
const RETRY_TIMEOUT_MS = 15_000;

/**
 * What a recording tries, in order, each in a new capture window (so one that crashed or hung is
 * replaced too). `working` is the source that worked last time the configured one didn't, tried
 * first. The picker is never swapped for another source: cancelling it means "don't record that".
 */
function macCaptureAttempts(configured: MacCaptureStrategy, working: MacCaptureStrategy | null = null): MacCaptureAttempt[] {
  const automatic: MacCaptureStrategy[] = ['screen', 'frame'];
  const order = configured === 'picker'
    ? [configured]
    : [...new Set([working && automatic.includes(working) ? working : configured, configured, ...automatic])];
  return [
    ...order.map((strategy, i) => ({ strategy, microphoneOnly: false, timeoutMs: i === 0 ? FIRST_TIMEOUT_MS : RETRY_TIMEOUT_MS })),
    { strategy: configured, microphoneOnly: true, timeoutMs: RETRY_TIMEOUT_MS },
  ];
}

export type { MacCaptureAttempt };
export { macCaptureAttempts, MAC_CAPTURE_STRATEGIES, DEFAULT_MAC_CAPTURE_STRATEGY, normalizeMacCaptureStrategy };
