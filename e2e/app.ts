// Launches the built app with its own throwaway profile, so the test never touches a real one.

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const RESULTS = path.join(ROOT, 'e2e', 'results');

export interface RunningApp {
  app: ElectronApplication;
  page: Page;
}

export function createProfile(config: Record<string, unknown>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetmind-e2e-'));
  fs.writeFileSync(path.join(dir, 'meetmind-config.json'), JSON.stringify({
    // Nothing that reaches outside the test: no update check, no login item, no meeting prompts.
    autoLaunch: false,
    autoCheckUpdates: false,
    meetingDetection: false,
    onboardingComplete: true,
    theme: 'light',
    ...config,
  }));
  return dir;
}

export interface LaunchOptions {
  args?: string[];
  env?: Record<string, string>;
}

/** The packaged app in MEETMIND_E2E_APP, else the one built into dist/ (compile:electron and vite build). */
export async function launchApp(profile: string, { args = [], env: extraEnv = {} }: LaunchOptions = {}): Promise<RunningApp> {
  const packaged = process.env.MEETMIND_E2E_APP;
  if (!packaged && !fs.existsSync(path.join(ROOT, 'dist/renderer/index.html'))) {
    throw new Error('Build the app first: pnpm run compile:electron && pnpm run build:renderer');
  }
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value != null) env[key] = value;
  delete env.NODE_ENV; // "test" or "development" would change which renderer is loaded
  // The login item (~/.config/autostart) of an installed MeetMind must stay as it is.
  env.XDG_CONFIG_HOME = path.join(profile, 'xdg-config');
  Object.assign(env, extraEnv);

  const app = await electron.launch({
    executablePath: packaged ? path.resolve(packaged) : createRequire(import.meta.url)('electron') as string,
    args: [
      ...(packaged ? [] : ['.']),
      `--user-data-dir=${profile}`,
      // Chromium's sandbox refuses to run as root, which containers do.
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      ...args,
    ],
    cwd: ROOT,
    env,
    timeout: 30_000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
  if (path.resolve(userData) !== path.resolve(profile)) {
    await app.close();
    throw new Error(`The app is not using the test profile: ${userData}`);
  }
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return { app, page };
}

/** Closing the window only hides the app to the tray, so quit it. */
export async function quitApp({ app }: RunningApp) {
  const exited = app.waitForEvent('close');
  await app.evaluate(({ app: electronApp }) => { setImmediate(() => electronApp.quit()); });
  await exited;
}

/** Saves a screenshot to e2e/results (gitignored; CI uploads it when the test fails). */
export async function screenshot(page: Page, name: string) {
  await page.screenshot({ path: path.join(RESULTS, `${name}.png`), animations: 'disabled' });
}

/** Plays a tone on the default output until stopped, so a recording isn't silent. */
export function playTone(dir: string): ChildProcess {
  const rate = 16_000;
  const samples = rate * 120;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin((i / rate) * 440 * 2 * Math.PI) * 12_000), 44 + i * 2);
  const file = path.join(dir, 'tone.wav');
  fs.writeFileSync(file, wav);
  const player = spawn('paplay', [file], { stdio: ['ignore', 'ignore', 'inherit'] });
  player.on('error', () => {}); // reported by the test, which finds no player running
  return player;
}
