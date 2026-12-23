// Saved API keys, in the built app: encrypted by the system keyring after an update from a version that
// kept them as plain text, still working after a restart, and kept as they are without a keyring.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FeedEvent } from './fakes';
import { useMeetMind } from './harness';
import { startKeyring } from './keyring';

const EVENTS: FeedEvent[] = [{ uid: 'later@e2e', title: 'Later', start: 300, end: 330, lines: [] }];
const KEYS = { assemblyAiApiKey: 'e2e-secret-assembly', groqApiKey: 'e2e-secret-groq', notionToken: 'e2e-secret-notion' };

let keyring: Awaited<ReturnType<typeof startKeyring>>;
beforeAll(async () => { keyring = await startKeyring(); });
const encrypted = useMeetMind({ name: 'keys', events: EVENTS, config: KEYS, launch: () => keyring.launch });
const plain = useMeetMind({ name: 'keys-plain', config: KEYS, launch: () => ({ args: ['--password-store=basic'] }) });
afterAll(() => { keyring?.stop(); });

type App = typeof encrypted;
const settingsFile = (app: App) => fs.readFileSync(path.join(app.profile(), 'meetmind-config.json'), 'utf8');
const keysIn = async (app: App) => {
  const config = await app.page().evaluate(() => window.meetmind.config.get());
  return { assemblyAiApiKey: config.assemblyAiApiKey, groqApiKey: config.groqApiKey, notionToken: config.notionToken };
};
const record = (app: App) => app.recordMeeting(() => app.page().getByRole('banner').getByRole('button', { name: 'Record', exact: true }).click());

async function protection(app: App) {
  await app.nav('Settings');
  await app.page().getByRole('tab', { name: 'System' }).click();
  const card = app.page().locator('section.card', { has: app.page().getByRole('heading', { name: 'Saved keys' }) });
  await card.scrollIntoViewIfNeeded();
  return card.getByRole('status').innerText();
}

describe('with a system keyring', () => {
  it('encrypts keys an older version saved as plain text', async () => {
    await expect.poll(() => settingsFile(encrypted)).not.toContain('e2e-secret');
    expect(settingsFile(encrypted)).not.toContain('calendar.ics');
    expect(await keysIn(encrypted)).toEqual(KEYS);
    expect(await protection(encrypted)).toBe('Encrypted');
    await encrypted.shot('protected');
  });

  it('writes notes with them, also after a restart', async () => {
    await record(encrypted);
    await encrypted.restart();
    expect(await keysIn(encrypted)).toEqual(KEYS);
    const calendars = await encrypted.page().evaluate(() => window.meetmind.calendar.list());
    expect(calendars.sources).toHaveLength(1);
    await record(encrypted);
  });

  it('encrypts a key typed in Settings', async () => {
    await encrypted.page().evaluate(() => window.meetmind.config.setMultiple({ groqApiKey: 'e2e-secret-new' }));
    expect(settingsFile(encrypted)).not.toContain('e2e-secret');
    expect((await keysIn(encrypted)).groqApiKey).toBe('e2e-secret-new');
  });
});

describe('without a system keyring', () => {
  it('keeps the keys working and says they aren’t encrypted', async () => {
    expect(await keysIn(plain)).toEqual(KEYS);
    expect(settingsFile(plain)).toContain('e2e-secret-groq');
    expect(await protection(plain)).toBe('Not encrypted');
    await record(plain);
  });
});
