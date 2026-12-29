// `MeetMind --smoke` (or `electron . --smoke`): a headless self-test of a packaged app, run by CI
// on the Windows, macOS and Linux builds since there is no Mac or Linux machine to click through. Uses a throwaway
// profile, opens the meeting overlay, the main window and the capture window for a moment each, prints one line
// `MEETMIND_SMOKE {json}` and exits 0 if every check passed, 1 otherwise.
//
// Checks: config + database open; a meeting saves, is backed up, and comes back after the file is damaged; ffmpeg/ffprobe are found and run; ffmpeg encodes a 1 s Opus
// WebM (what the renderer records) and convertWebmToWav turns it into 16 kHz WAV; ffprobe reads
// its duration; koffi loads (Windows, macOS); on Linux, pactl reaches the audio server and the
// bundled ffmpeg records a second from the default output's monitor (the FFmpeg fallback); the
// permissions API answers; the meeting-detection backend loads and returns lists, including the
// WASAPI audio sessions (Windows), PulseAudio recording streams (Linux) or Core Audio processes
// (macOS) it reads the mic users from, and on macOS finds a window by its title; the meeting overlay window loads, shows a prompt and its renderer acknowledges it; the
// main window loads the app and its renderer reports it mounted; the capture window loads; a saved key
// reads back, and on Windows is encrypted in the settings file.

import { app, BrowserWindow } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { errorMessage } from './utils/errors';
import type { FfmpegCandidate } from './audio/ffmpeg-path';
import type { DetectionBackend } from './detection/meeting-detector';

// The modules below are loaded with `require` inside the checks, not imported: the config store
// opens the profile folder as soon as it loads, which has to wait for `setPath` below. Their types
// come from `typeof import(...)`.

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meetmind-smoke-'));
app.setPath('userData', profile);
app.dock?.hide();
// Several windows are opened and closed in turn; Electron's default would quit after the first.
app.on('window-all-closed', () => {});

interface SmokeCheck {
  name: string;
  ok: boolean;
  detail?: unknown;
  error?: string;
}

const checks: SmokeCheck[] = [];

async function check(name: string, fn: () => unknown) {
  try {
    const detail = await fn();
    checks.push({ name, ok: true, detail: detail ?? null });
  } catch (err) {
    checks.push({ name, ok: false, error: errorMessage(err) || String(err) });
  }
}

function run(cmd: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} exited ${code}: ${stderr.slice(-300)}`))));
  });
}

// macOS: the real Core Audio and CoreGraphics calls, repeated so a wrong binding or a reference
// released twice crashes here rather than on a user's Mac, and a leak shows up as memory growth.
async function probeMacDetection(backend: DetectionBackend) {
  const mac: typeof import('./detection/mac') = require('./detection/mac');
  const title = 'MeetMind smoke: Prüfung 会議 🎙';
  const win = new BrowserWindow({ width: 420, height: 240, title, webPreferences: { sandbox: true } });
  try {
    await win.loadURL('about:blank');
    win.setTitle(title);
    const startedAt = Date.now();
    let found = mac.probe(title);
    while (!found.ownWindow && Date.now() - startedAt < 5000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      found = mac.probe(title);
    }
    if (!found.windows) throw new Error('the window list is empty');
    if (!found.ownWindow) throw new Error(`MeetMind's own window is not among ${found.windows} windows`);
    if (found.ownWindow.width !== 420) throw new Error(`unexpected window bounds: ${JSON.stringify(found.ownWindow)}`);

    // Growth in later batches is a leak; in the first it is only caches filling up. Yields between
    // rounds, as polling does, so macOS can free what it releases at the end of an event.
    const grewKb = async (read: () => unknown) => {
      const batches: number[] = [];
      for (let batch = 0; batch < 4; batch++) {
        const before = process.memoryUsage().rss;
        for (let i = 0; i < 400; i++) {
          read();
          if (i % 10 === 9) await new Promise((resolve) => setTimeout(resolve, 1));
        }
        batches.push(Math.round((process.memoryUsage().rss - before) / 1024));
      }
      return batches;
    };
    const startedLoops = Date.now();
    const micGrewKb = await grewKb(() => backend.readMicUsers());
    const windowsGrewKb = await grewKb(() => mac.probe(title));
    return { ...found, rawWindows: found.windows, micGrewKb, windowsGrewKb, loopsMs: Date.now() - startedLoops };
  } finally {
    win.destroy();
  }
}

app.whenReady().then(async () => {
  await check('config', () => {
    const { getConfig }: typeof import('./utils/config') = require('./utils/config');
    const config = getConfig();
    return { theme: config.theme, macCaptureStrategy: config.macCaptureStrategy };
  });

  await check('database', async () => {
    const db: typeof import('./db/sessions') = require('./db/sessions');
    await db.initialize();
    return { sessions: db.listSessions().length };
  });

  // Locking, flushing and swapping files behave differently per system, so: save many times, back up,
  // damage the meetings file, and start again from the backup, as the app does.
  await check('save-and-recover', async () => {
    const db: typeof import('./db/sessions') = require('./db/sessions');
    const { createBackupService }: typeof import('./services/backup') = require('./services/backup');
    const { getConfig }: typeof import('./utils/config') = require('./utils/config');
    const file = path.join(profile, 'meetmind.db');
    db.createSession({ id: 'smoke', title: 'Smoke test', status: 'complete' });
    const startedAt = Date.now();
    for (let i = 1; i <= 20; i++) db.updateSession('smoke', { title: `Smoke test ${i}` });
    const saveMs = (Date.now() - startedAt) / 20;
    if (db.getSaveProblem()) throw new Error(`could not save: ${db.getSaveProblem()?.reason}`);

    const service = createBackupService({
      getRecordingsDir: () => path.join(profile, 'recordings'),
      appVersion: app.getVersion(),
      db,
      config: { get: getConfig, credentialKeys: [], isCredentialLocked: () => false, apply: () => {} },
      logger: { info: () => {}, warn: () => {} },
    });
    const backup = path.join(profile, 'smoke-backup.zip');
    await service.create(backup, { audio: false, settings: false, password: '' });

    fs.truncateSync(file, fs.statSync(file).size >> 1);
    const problem = await db.initialize({
      recover: async () => {
        const archive = await service.open(backup);
        try { return archive.meetings; } finally { await archive.close(); }
      },
    });
    if (problem?.reason !== 'damaged' || !problem.setAside || !fs.existsSync(problem.setAside)) throw new Error(`damage not handled: ${JSON.stringify(problem)}`);
    if (await db.initialize()) throw new Error('the recovered file does not open');
    if (db.getSession('smoke')?.title !== 'Smoke test 20') throw new Error('the meeting did not come back');
    db.deleteSession('smoke');
    db.close();
    const left = fs.readdirSync(profile).filter((name) => /^meetmind\.db./.test(name));
    if (left.length > 0) throw new Error(`files left behind: ${left.join(', ')}`);
    return { saveMs, sqlite: process.versions.sqlite };
  });

  const { locate }: typeof import('./audio/ffmpeg-path') = require('./audio/ffmpeg-path');
  let ffmpeg: FfmpegCandidate | null = null;
  await check('ffmpeg', async () => {
    ffmpeg = locate('ffmpeg');
    if (!ffmpeg) throw new Error('ffmpeg not found');
    await run(ffmpeg.path, ['-hide_banner', '-version']);
    return ffmpeg;
  });
  await check('ffprobe', async () => {
    const ffprobe = locate('ffprobe');
    if (!ffprobe) throw new Error('ffprobe not found');
    await run(ffprobe.path, ['-hide_banner', '-version']);
    return ffprobe;
  });

  await check('webm-to-wav', async () => {
    if (!ffmpeg) throw new Error('skipped: no ffmpeg');
    const { convertWebmToWav, getMediaDurationSeconds }: typeof import('./audio/recorder') = require('./audio/recorder');
    const webm = path.join(profile, 'tone.webm');
    const wav = path.join(profile, 'tone.wav');
    await run(ffmpeg.path, ['-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', '-y', webm]);
    await convertWebmToWav(webm, wav);
    const seconds = getMediaDurationSeconds(wav);
    if (seconds === null || !(seconds > 0.5)) throw new Error(`unexpected WAV duration: ${seconds}`);
    return { seconds };
  });

  await check('koffi', () => {
    // Nothing loads koffi on Linux, and electron-builder leaves its Linux binaries out.
    if (process.platform === 'linux') return { skipped: 'not used on Linux' };
    const koffi = require('koffi');
    return { version: koffi.version || 'loaded' };
  });

  if (process.platform === 'linux') {
    await check('linux-audio', async () => {
      const { pulseInfo }: typeof import('./audio/pulse') = require('./audio/pulse');
      const { ffmpegSupportsPulse, getMediaDurationSeconds }: typeof import('./audio/recorder') = require('./audio/recorder');
      // The bundled build must record from PulseAudio; a distro ffmpeg in development may not.
      const pulseInput = !!ffmpeg && ffmpegSupportsPulse(ffmpeg.path);
      if (ffmpeg?.source === 'bundled' && !pulseInput) throw new Error('bundled ffmpeg has no pulse input');
      let info: Awaited<ReturnType<typeof pulseInfo>>;
      try {
        info = await pulseInfo();
      } catch (err) {
        return { available: false, reason: errorMessage(err), pulseInput };
      }
      if (!info.defaultSink || !pulseInput || !ffmpeg) return { available: true, ...info, pulseInput, recorded: false };
      // Records 1 s of the default output's monitor, as the FFmpeg fallback does.
      const wav = path.join(profile, 'monitor.wav');
      await run(ffmpeg.path, ['-hide_banner', '-f', 'pulse', '-i', `${info.defaultSink}.monitor`, '-t', '1', '-ac', '1', '-ar', '16000', '-y', wav]);
      const seconds = getMediaDurationSeconds(wav);
      if (seconds === null || !(seconds > 0.5)) throw new Error(`unexpected monitor recording duration: ${seconds}`);
      return { available: true, ...info, pulseInput, recorded: seconds };
    });
  }

  await check('permissions', () => require('./services/permissions').getPermissionStatus());

  await check('meeting-detection', async () => {
    const isLinux = process.platform === 'linux';
    const isMac = process.platform === 'darwin';
    const backend: DetectionBackend = isLinux ? require('./detection/linux')
      : isMac ? require('./detection/mac') : require('./detection/win32');
    if (!backend.isAvailable()) {
      // Linux needs pactl, which is a system package rather than part of the app.
      if (isLinux) return { available: false, reason: backend.getLoadError()?.message };
      throw new Error(backend.getLoadError()?.message || 'backend unavailable');
    }
    // Runs the WASAPI COM calls for real: a bad binding crashes here. An audio API error is only
    // reported, since CI runners may have no audio service and the app falls back to the registry.
    // The Linux readers refresh in the background, so read twice.
    backend.readMicUsers();
    if (isLinux) await new Promise((resolve) => setTimeout(resolve, 1500));
    const mic = backend.readMicUsers();
    const windows = backend.listVisibleWindows();
    if (!Array.isArray(mic.sessions) || !Array.isArray(mic.registry) || !Array.isArray(windows)) {
      throw new Error('backend returned non-arrays');
    }
    const native = isMac ? await probeMacDetection(backend) : undefined;
    if (isMac && mic.sessionsError) throw new Error(mic.sessionsError);
    return {
      ...native,
      available: true,
      audioSessions: mic.sessionsError ? `unavailable: ${mic.sessionsError}` : 'ok',
      sessionMicApps: mic.sessions.length,
      registryMicApps: mic.registry.length,
      windows: windows.length,
    };
  });

  await check('meeting-overlay', async () => {
    const overlay: typeof import('./overlay/overlay-window') = require('./overlay/overlay-window');
    overlay.registerOverlayIpc();
    const startedAt = Date.now();
    overlay.showOverlay({
      mode: 'prompt',
      meeting: {
        key: 'smoke', platform: 'meet', platformLabel: 'Google Meet', appLabel: 'Smoke test', title: 'Smoke test', bounds: null, url: '',
      },
    });
    try {
      // Only up to the renderer's acknowledgement: CI runners may not composite, so the paint
      // check that follows it in the app is skipped here.
      for (;;) {
        const phase = overlay.getOverlayPhase();
        if (phase === 'shown') return { ms: Date.now() - startedAt };
        if (phase === 'failed') throw new Error('overlay failed to show (see log)');
        if (Date.now() - startedAt > 15000) throw new Error(`overlay stuck in ${phase}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } finally {
      overlay.destroyOverlay();
    }
  });

  // The main window is created on demand and replaced when it fails, so creating one has to work
  // every time: load the app in it and wait for the renderer to report that it mounted.
  await check('main-window', async () => {
    const mainWindow: typeof import('./window/main-window') = require('./window/main-window');
    mainWindow.registerMainWindowIpc();
    const startedAt = Date.now();
    mainWindow.openMainWindow();
    try {
      for (;;) {
        const phase = mainWindow.getMainWindowPhase();
        if (phase === 'ready') return { ms: Date.now() - startedAt };
        if (phase === 'failed' || phase === 'none') throw new Error(`main window ${phase} (see log)`);
        if (Date.now() - startedAt > 25000) throw new Error(`main window stuck in ${phase}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } finally {
      mainWindow.destroyMainWindow();
    }
  });

  // Recordings run in a hidden capture window: check that it loads and its page answers. Opening
  // the audio devices themselves is left to a real recording (CI runners have none to open).
  await check('capture-window', async () => {
    const capture: typeof import('./audio/capture-window') = require('./audio/capture-window');
    capture.registerCaptureIpc();
    const startedAt = Date.now();
    await capture.probeCaptureWindow();
    return { ms: Date.now() - startedAt };
  });

  // Last, so Windows has had time to save its encryption key (see utils/config.ts). There a key must
  // end up encrypted; Linux needs a keyring, which CI runners don't unlock, and macOS starts with
  // the switch off, so those only report how keys are saved.
  await check('key-encryption', async () => {
    const config: typeof import('./utils/config') = require('./utils/config');
    if (process.platform === 'darwin') return config.getKeyStorageStatus();
    const secret = 'smoke-test-key';
    config.setConfig('openaiApiKey', secret);
    const startedAt = Date.now();
    config.protectSavedKeys();
    while (process.platform === 'win32' && config.getKeyStorageStatus().state !== 'encrypted' && Date.now() - startedAt < 20_000) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      config.protectSavedKeys();
    }
    const status = config.getKeyStorageStatus();
    if (config.getConfig().openaiApiKey !== secret) throw new Error('a saved key reads back differently');
    const inFile = fs.readFileSync(path.join(profile, 'meetmind-config.json'), 'utf8').includes(secret);
    if (process.platform === 'win32' && status.state !== 'encrypted') throw new Error(`keys are not encrypted: ${status.reason}`);
    if (inFile !== (status.state !== 'encrypted')) throw new Error(`the settings file does not match "${status.state}"`);
    return { ...status, ms: Date.now() - startedAt };
  });

  const ok = checks.every((c) => c.ok);
  const report = { ok, version: app.getVersion(), platform: process.platform, arch: process.arch, packaged: app.isPackaged, checks };
  process.stdout.write(`MEETMIND_SMOKE ${JSON.stringify(report)}\n`);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* temp dir */ }
  app.exit(ok ? 0 : 1);
});
