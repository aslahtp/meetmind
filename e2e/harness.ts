// One running app with its fake services, and the steps the end-to-end tests share. Each test file
// makes its own, so the files can run side by side.

import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import type { Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import type { Session } from '@shared';
import { createProfile, launchApp, playTone, quitApp, screenshot, type LaunchOptions, type RunningApp } from './app';
import { fakeAssemblyAI, serveCalendar, serveNotesModel, type FeedEvent } from './fakes';

const RECORD_MS = 4000;

interface MeetMindOptions {
  name: string;
  /** Events of a calendar the app is connected to; without them it has none. */
  events?: FeedEvent[];
  config?: Record<string, unknown>;
  /** Asked before each launch. */
  launch?: () => LaunchOptions;
}

/** Call it at the top of a test file: it starts the app before the tests and cleans up after them. */
export function useMeetMind({ name, events, config = {}, launch }: MeetMindOptions) {
  let calendar: Awaited<ReturnType<typeof serveCalendar>> | undefined;
  let model: Awaited<ReturnType<typeof serveNotesModel>>;
  let profile: string;
  let tone: ChildProcess;
  let running: RunningApp;
  let failed = false;

  const page = () => running.page;
  const button = (label: string) => page().getByRole('button', { name: label, exact: true });
  const dialog = () => page().getByRole('dialog');
  const nav = (label: string) => page().getByRole('navigation', { name: 'Main' }).getByRole('button', { name: label }).click();
  const prompts = () => model.prompts;
  const lastPrompt = () => model.prompts[model.prompts.length - 1];

  const sessions = (): Promise<Session[]> => page().evaluate(() => window.meetmind.sessions.list());

  async function session(id: string): Promise<Session> {
    const found = (await sessions()).find((s) => s.id === id);
    if (!found) throw new Error(`No meeting ${id}`);
    return found;
  }

  async function start() {
    running = await launchApp(profile, launch?.());
    await fakeAssemblyAI(running.app);
  }

  /** `between` runs while the app is closed. */
  async function restart(between?: () => void) {
    await quitApp(running);
    between?.();
    await start();
  }

  /** Waits until a run has asked the model again (after `promptsBefore` prompts) and saved its notes. */
  async function waitForNotes(id: string, promptsBefore: number) {
    await expect.poll(async () => {
      const { status, last_error: error } = await session(id);
      if (status === 'error') return `error: ${error}`;
      return model.prompts.length > promptsBefore ? status : 'waiting for the model';
    }, { timeout: 30_000, interval: 250 }).toBe('complete');
  }

  /**
   * Runs `begin` (which starts a recording), records for a moment, stops, and waits for the notes.
   * `during` replaces the moment and the stop.
   */
  async function recordMeeting(begin: () => Promise<void>, during?: () => Promise<void>) {
    const before = new Set((await sessions()).map((s) => s.id));
    const promptsBefore = model.prompts.length;
    await begin();
    await button('Stop recording').waitFor();
    const [created] = (await sessions()).filter((s) => !before.has(s.id));
    if (during) {
      await during();
    } else {
      await page().waitForTimeout(RECORD_MS);
      await button('Stop recording').click();
    }
    await waitForNotes(created.id, promptsBefore);
    return created.id;
  }

  async function openMeeting(title: string, tab: 'Summary' | 'Transcript') {
    await nav('Meetings');
    await page().getByRole('main').getByRole('button', { name: title }).first().click();
    await page().getByRole('tab', { name: tab }).click();
  }

  async function regenerateNotes(id: string) {
    await page().getByRole('tab', { name: 'Summary' }).click();
    const before = model.prompts.length;
    await button('Regenerate notes').click();
    await dialog().getByRole('button', { name: 'Regenerate' }).click();
    await waitForNotes(id, before);
  }

  async function toggleNotesSetting(label: string) {
    await nav('Settings');
    await page().getByRole('tab', { name: 'Notes' }).click();
    await page().getByRole('switch', { name: label }).click();
    await shot('settings');
    await button('Save changes').click();
    await page().getByText('Saved', { exact: true }).waitFor();
  }

  const shot = (label: string) => screenshot(page(), `${name}-${label}`);

  beforeAll(async () => {
    if (events) calendar = await serveCalendar(events);
    model = await serveNotesModel();
    profile = createProfile({
      sttService: 'assemblyai',
      assemblyAiApiKey: 'e2e-placeholder',
      llmProvider: 'custom',
      llmModels: { custom: 'e2e-model' },
      customLlmBaseUrl: model.baseUrl,
      ...config,
    });
    tone = playTone(profile);
    await start();
    if (!calendar) return;
    const added = await page().evaluate((url) => window.meetmind.calendar.add({ type: 'ics', url }), `${calendar.url}/calendar.ics`);
    expect(added).toMatchObject({ success: true });
  });

  afterEach(async ({ task }) => {
    if (task.result?.state !== 'fail' || failed) return;
    failed = true;
    await shot('failure').catch(() => {});
    const log = await sessions().then((list) => JSON.stringify(list, null, 1), String);
    console.error('Meetings when it failed:', log.slice(0, 6000));
  });

  afterAll(async () => {
    tone?.kill();
    if (running) await quitApp(running).catch(() => {});
    await Promise.all([calendar?.close(), model?.close()]);
    if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  });

  /** The floating meeting overlay (its own window, shown when `meetingDetection` is on). */
  async function overlay() {
    const isOverlay = (p: Page) => p.url().includes('overlay.html');
    return running.app.windows().find(isOverlay) ?? running.app.waitForEvent('window', { predicate: isOverlay, timeout: 10_000 });
  }

  return {
    page, overlay, main: () => running.app, profile: () => profile, sessions, button, dialog, nav, prompts, lastPrompt, session, restart, waitForNotes, recordMeeting, openMeeting,
    regenerateNotes, toggleNotesSetting, shot,
  };
}
