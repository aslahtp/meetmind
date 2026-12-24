import { describe, it, expect } from 'vitest';
import { CAPTURE_STRATEGIES, HEARD_THRESHOLD, describeAudioTest, peakOf } from '../renderer/lib/audioTest';

import { macCaptureAttempts, MAC_CAPTURE_STRATEGIES, DEFAULT_MAC_CAPTURE_STRATEGY, normalizeMacCaptureStrategy } from '../electron/audio/mac-capture';
import { FFMPEG_VERSION, ffmpegDownloads, pinnedTargets } from '../electron/audio/ffmpeg-sources';
import { archiveType } from '../electron/audio/ffmpeg-fetch';

describe('mac capture strategies', () => {
  it('falls back to the default for unknown values', () => {
    expect(normalizeMacCaptureStrategy('frame')).toBe('frame');
    expect(normalizeMacCaptureStrategy('bogus')).toBe(DEFAULT_MAC_CAPTURE_STRATEGY);
    expect(normalizeMacCaptureStrategy(undefined)).toBe(DEFAULT_MAC_CAPTURE_STRATEGY);
  });

  it('the Settings test offers exactly the strategies main understands', () => {
    expect(CAPTURE_STRATEGIES.map((s) => s.id).sort()).toEqual([...MAC_CAPTURE_STRATEGIES].sort());
  });
});

describe('macCaptureAttempts', () => {
  const order = (...args: Parameters<typeof macCaptureAttempts>) =>
    macCaptureAttempts(...args).map((a) => (a.microphoneOnly ? 'mic' : a.strategy));

  it('tries the chosen source, the other automatic one, then the microphone alone', () => {
    expect(order('screen')).toEqual(['screen', 'frame', 'mic']);
    expect(order('frame')).toEqual(['frame', 'screen', 'mic']);
  });

  it('never replaces the system picker, nor opens it unless chosen', () => {
    expect(order('picker')).toEqual(['picker', 'mic']);
    expect(order('picker', 'screen')).toEqual(['picker', 'mic']);
    expect(order('screen', 'picker')).toEqual(['screen', 'frame', 'mic']);
  });

  it('starts with the source that worked last time', () => {
    expect(order('screen', 'frame')).toEqual(['frame', 'screen', 'mic']);
  });

  it('gives only the first attempt time for permission prompts', () => {
    const [first, ...rest] = macCaptureAttempts('screen').map((a) => a.timeoutMs);
    expect(first).toBe(60_000);
    expect(rest.every((ms) => ms < 20_000)).toBe(true);
  });
});

describe('describeAudioTest', () => {
  it('reports heard audio as ok', () => {
    expect(describeAudioTest({ peak: 0.4, ended: false })!.tone).toBe('ok');
  });

  it('reports silence as a warning, not a failure (nothing may have been playing)', () => {
    expect(describeAudioTest({ peak: HEARD_THRESHOLD / 2, ended: false })!.tone).toBe('warning');
  });

  it('reports a stream that ended at once without audio as an error', () => {
    expect(describeAudioTest({ peak: 0, ended: true })!.tone).toBe('error');
  });

  it('passes errors through', () => {
    expect(describeAudioTest({ error: 'Permission denied' })).toEqual({ tone: 'error', text: 'Failed: Permission denied' });
    expect(describeAudioTest(null)).toBeNull();
  });

  it('peakOf takes the largest absolute sample', () => {
    expect(peakOf(new Float32Array([0.1, -0.5, 0.3]))).toBeCloseTo(0.5);
    expect(peakOf(new Float32Array([]))).toBe(0);
  });
});

const downloadsFor = (platform: string, arch: string) => {
  const downloads = ffmpegDownloads(platform, arch);
  if (!downloads) throw new Error(`no pinned FFmpeg for ${platform}-${arch}`);
  return downloads;
};

describe('ffmpegDownloads', () => {
  it('pins every shipped platform/arch', () => {
    expect(pinnedTargets().sort()).toEqual(['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64']);
  });

  it('pins an https zip or tar.xz and a SHA-256 for each download, and covers ffmpeg and ffprobe exactly once', () => {
    for (const target of pinnedTargets()) {
      const [platform, arch] = target.split('-');
      const downloads = downloadsFor(platform, arch);
      for (const d of downloads) {
        expect(d.url).toMatch(/^https:\/\/.+\.(zip|tar\.xz)$/);
        expect(d.url).toContain(FFMPEG_VERSION);
        expect(d.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(downloads.flatMap((d) => d.tools).sort()).toEqual(['ffmpeg', 'ffprobe']);
    }
  });

  it('unpacks each archive by its extension', () => {
    expect(archiveType('https://example.com/a/ffmpeg-9.0.2-linux64-gpl-9.0.tar.xz')).toBe('tar.xz');
    expect(archiveType('https://example.com/a/ffmpeg.zip')).toBe('zip');
    expect(archiveType(downloadsFor('linux', 'x64')[0]?.url ?? '')).toBe('tar.xz');
  });

  it('has nothing for other platforms or architectures', () => {
    expect(ffmpegDownloads('linux', 'arm64')).toBeNull();
    expect(ffmpegDownloads('darwin', 'ia32')).toBeNull();
  });
});
