// Moving to another computer in the built app: one MeetMind makes a backup, another with an empty
// profile restores it. The file pickers are answered by the test; everything else is the real thing.

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import yauzl from 'yauzl';
import { useMeetMind } from './harness';

const KEY = 'e2e-secret-assembly';
const PASSWORD = 'correct horse battery';
const old = useMeetMind({ name: 'backup-old', config: { assemblyAiApiKey: KEY, theme: 'dark', pdfIncludeTranscript: true, micDevice: 'Old mic' }, events: [] });
const fresh = useMeetMind({ name: 'backup-new', config: { assemblyAiApiKey: '', customLlmBaseUrl: '' } });

type App = typeof old;
const file = (name: string) => path.join(old.profile(), name);
const recording = (app: App, id: string) => path.join(app.profile(), 'recordings', `${id}.wav`);
const toast = (app: App, text: RegExp) => app.page().getByText(text).first().waitFor();

async function answerPicker(app: App, target: string) {
  await app.main().evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, target);
}

async function openStorage(app: App) {
  await app.nav('Settings');
  await app.page().getByRole('tab', { name: 'Storage' }).click();
}

async function openBackup(name: string, password?: string) {
  await answerPicker(fresh, file(name));
  await openStorage(fresh);
  await fresh.button('Restore…').click();
  // With automatic backups on this computer, those are listed first.
  const pickFile = fresh.dialog().getByRole('button', { name: 'Choose a file…' });
  await fresh.dialog().waitFor();
  if (await pickFile.isVisible()) await pickFile.click();
  if (password === undefined) return;
  await fresh.dialog().getByLabel('Password', { exact: true }).fill(password);
  await fresh.dialog().getByRole('button', { name: 'Open backup' }).click();
}

async function readSettings(zipFile: string) {
  const zip = await yauzl.openPromise(zipFile, { lazyEntries: true, autoClose: false });
  let text = '';
  for await (const entry of zip.eachEntry()) {
    if (entry.fileName !== 'settings.json') continue;
    for await (const part of await zip.openReadStreamPromise(entry)) text += part;
  }
  zip.close();
  return text;
}

describe('backing up on one computer and restoring on another', () => {
  let id = '';

  it('saves a backup with audio and a password', async () => {
    id = await old.recordMeeting(() => old.page().getByRole('banner').getByRole('button', { name: 'Record', exact: true }).click(), async () => {
      await old.page().waitForTimeout(3000);
      await openStorage(old);
      await old.button('Save a copy…').click();
      await old.dialog().getByRole('button', { name: 'Choose where to save' }).click();
      await old.dialog().getByText('Stop the recording first.').waitFor();
      await old.dialog().getByRole('button', { name: 'Cancel' }).click();
      await old.button('Stop recording').click();
    });

    await openStorage(old);
    await answerPicker(old, file('full.meetmind'));
    await old.button('Save a copy…').click();
    await old.dialog().getByRole('switch', { name: 'Audio recordings' }).click();
    await old.dialog().getByRole('switch', { name: 'Protect with a password' }).click();
    await old.dialog().getByLabel('Password', { exact: true }).fill(PASSWORD);
    const save = old.dialog().getByRole('button', { name: 'Choose where to save' });
    expect(await save.isDisabled()).toBe(true);
    await old.dialog().getByLabel('Repeat password').fill(PASSWORD);
    await old.shot('create');
    await save.click();
    await toast(old, /Saved full\.meetmind/);
    expect(fs.readFileSync(file('full.meetmind')).subarray(0, 8).toString()).toBe('MMBACKUP');
  });

  it('leaves API keys out of a backup without a password', async () => {
    await answerPicker(old, file('plain.zip'));
    await old.button('Save a copy…').click();
    await old.shot('create-plain');
    await old.dialog().getByRole('button', { name: 'Choose where to save' }).click();
    await toast(old, /Saved plain\.zip/);
    const saved = await readSettings(file('plain.zip'));
    expect(JSON.parse(saved)).toMatchObject({ settings: { theme: 'dark' } });
    expect(saved).not.toContain(KEY);
    expect(saved).not.toContain('calendar.ics');
  });

  it('refuses a wrong password and changes nothing', async () => {
    await openBackup('full.meetmind', 'wrong password');
    await fresh.dialog().getByText('That password doesn’t open this backup.').waitFor();
    await fresh.shot('wrong-password');
    await fresh.dialog().getByRole('button', { name: 'Cancel' }).click();
    expect(await fresh.sessions()).toEqual([]);
  });

  it('brings back the meeting, its audio, settings and keys', async () => {
    await openBackup('full.meetmind', PASSWORD);
    await fresh.dialog().getByText('Included, with API keys').waitFor();
    await fresh.shot('preview');
    await fresh.dialog().getByRole('button', { name: 'Add 1 meeting' }).click();
    await toast(fresh, /Added 1 meeting, restored settings, filled in missing keys and logins\./);
    await fresh.shot('restored');

    const original = await old.session(id);
    expect(await fresh.session(id)).toEqual({ ...original, audio_path: recording(fresh, id) });
    expect(fs.readFileSync(recording(fresh, id)).equals(fs.readFileSync(recording(old, id)))).toBe(true);
    expect(await fresh.page().evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
    expect(await fresh.page().evaluate(() => window.meetmind.config.get()))
      .toMatchObject({ assemblyAiApiKey: KEY, theme: 'dark', pdfIncludeTranscript: true, micDevice: '' });
    expect((await fresh.page().evaluate(() => window.meetmind.calendar.list())).sources).toHaveLength(1);
  });

  it('adds nothing when restored again, also after a restart', async () => {
    await fresh.restart();
    await openBackup('full.meetmind', PASSWORD);
    await fresh.dialog().getByText('All meetings in this backup are already here, with the same contents.').waitFor();
    expect(await fresh.dialog().getByRole('button', { name: 'Restore settings' }).isDisabled()).toBe(true);
    await fresh.shot('again');
    await fresh.dialog().getByRole('button', { name: 'Cancel' }).click();
    expect(await fresh.sessions()).toHaveLength(1);
  });

  it('can use the restored meeting and settings', async () => {
    const [{ title }] = await fresh.sessions();
    await fresh.openMeeting(title, 'Transcript');
    await fresh.page().getByText('offers go out on Monday', { exact: false }).first().waitFor();
    // The restored settings point at the old computer's model, so the new notes come from there.
    await fresh.page().getByRole('banner').getByRole('button', { name: 'Record', exact: true }).click();
    await fresh.button('Stop recording').waitFor();
    await fresh.page().waitForTimeout(3000);
    await fresh.button('Stop recording').click();
    await expect.poll(async () => (await fresh.sessions()).map((s) => s.status), { timeout: 30_000 }).toEqual(['complete', 'complete']);
  });
});
