import { describe, expect, it } from 'vitest';
import { systemAudioOptions } from '../renderer/lib/systemAudio';

describe('systemAudioOptions', () => {
  it('keeps gain control off the PulseAudio monitor on Linux', () => {
    expect(systemAudioOptions('linux')).toEqual({ audio: { autoGainControl: false }, video: true });
  });

  it('leaves Windows and macOS as they were', () => {
    for (const platform of ['win32', 'darwin']) expect(systemAudioOptions(platform)).toEqual({ audio: true, video: true });
  });
});
