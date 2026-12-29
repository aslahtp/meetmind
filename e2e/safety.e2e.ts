// Keeping meetings safe in the built app: a damaged meetings file, undoing a bad edit, and copies in
// a folder that another computer can restore from. The pickers are answered by the test.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { useMeetMind } from './harness';

const KEY = 'e2e-secret-assembly';
const PASSWORD = 'correct horse battery';
const pc = useMeetMind({ name: 'safety', config: { assemblyAiApiKey: KEY } });
const other = useMeetMind({ name: 'safety-other', config: { assemblyAiApiKey: '' } });

type App = typeof pc;
const inProfile = (name: string) => path.join(pc.profile(), name);
const backups = () => fs.readdirSync(inProfile('backups')).filter((name) => name.startsWith('MeetMind-auto-'));
const cloud = () => inProfile('My OneDrive');
const copies = () => fs.readdirSync(cloud()).flatMap((dir) => fs.readdirSync(path.join(cloud(), dir)).map((name) => path.join(cloud(), dir, name)));
const see = (app: App, text: RegExp | string) => app.page().getByText(text).first().waitFor();

async function answerPicker(app: App, target: string) {
  await app.main().evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, target);
}

async function openStorage(app: App) {
  await app.nav('Settings');
  await app.page().getByRole('tab', { name: 'Storage' }).click();
}

const backUpNow = async () => {
  await openStorage(pc);
  await pc.button('Back up now').click();
};

describe('keeping meetings safe', () => {
  let id = '';
  let title = '';

  it('backs up by itself after the first meeting', async () => {
    id = await pc.recordMeeting(() => pc.page().getByRole('banner').getByRole('button', { name: 'Record', exact: true }).click());
    ({ title } = await pc.session(id));
    await expect.poll(backups).toHaveLength(1);
    await openStorage(pc);
    await see(pc, /Last backup: Today at/);
    await pc.shot('card');
    expect(fs.readFileSync(inProfile(`backups/${backups()[0]}`)).includes(KEY)).toBe(false);
  });

  it('recovers from a damaged meetings file, and says so once', async () => {
    const before = await pc.session(id);
    const file = inProfile('meetmind.db');
    let damaged = Buffer.alloc(0);
    await pc.restart(() => {
      const good = fs.readFileSync(file);
      damaged = good.subarray(0, good.length >> 1);
      fs.writeFileSync(file, damaged);
      fs.copyFileSync(inProfile(`recordings/${id}.wav`), inProfile('recordings/lost-recording.wav'));
    });
    await pc.dialog().getByText('Your meetings were recovered').waitFor();
    await pc.page().waitForTimeout(1500);   // the start screen fades out over it
    await pc.shot('recovered');
    expect(await pc.session(id)).toEqual(before);
    expect(await pc.session('lost-recording')).toMatchObject({ title: 'Recovered recording', status: 'recorded' });
    const kept = fs.readdirSync(pc.profile()).filter((name) => name.startsWith('meetmind-damaged-'));
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(inProfile(kept[0])).equals(damaged)).toBe(true);

    await pc.dialog().getByRole('button', { name: 'OK' }).click();
    await pc.restart();
    expect(await pc.sessions()).toHaveLength(2);
    expect(await pc.dialog().count()).toBe(0);
  });

  it('brings back an older version of a meeting, and undoes that', async () => {
    const original = await pc.session(id);
    await pc.page().evaluate(([meeting]) => window.meetmind.sessions.updateNotes(meeting, { title: 'Bad edit', summary: 'Wrong' } as never), [id]);
    const edited = await pc.session(id);
    expect(edited.notes).not.toEqual(original.notes);

    await openStorage(pc);
    await pc.button('Restore…').click();
    await pc.shot('choose');
    await pc.dialog().getByRole('list', { name: 'Automatic backups' }).getByRole('button').last().click();
    const box = pc.dialog().getByRole('checkbox', { name: title });
    expect(await box.getAttribute('aria-checked')).toBe('false');
    await box.click();
    await pc.shot('pick');
    await pc.dialog().getByRole('button', { name: 'Replace 1 meeting' }).click();
    await pc.dialog().getByText('Replace 1 meeting?').waitFor();
    await pc.shot('confirm');
    expect((await pc.session(id)).notes).toEqual(edited.notes);
    await pc.dialog().getByRole('button', { name: 'Replace 1 meeting' }).click();
    await see(pc, /Replaced 1 meeting\. To undo it/);
    expect(await pc.session(id)).toEqual(original);

    await pc.button('Restore…').click();
    await pc.dialog().getByRole('button', { name: /Before a restore/ }).click();
    await pc.dialog().getByRole('checkbox').first().click();
    await pc.dialog().getByRole('button', { name: 'Replace 1 meeting' }).click();
    await pc.dialog().getByRole('button', { name: 'Replace 1 meeting' }).click();
    await expect.poll(async () => (await pc.session(id)).notes).toEqual(edited.notes);
  });

  it('copies to a folder with a password, for another computer to restore', async () => {
    fs.mkdirSync(cloud());
    await answerPicker(pc, cloud());
    await openStorage(pc);
    await pc.button('Choose a folder…').click();
    await pc.dialog().getByLabel('Password', { exact: true }).fill(PASSWORD);
    await pc.dialog().getByLabel('Repeat password').fill(PASSWORD);
    await pc.shot('folder');
    await pc.dialog().getByRole('button', { name: 'Protect and copy' }).click();
    await see(pc, /Last copy: Today at .* Protected with a password/);
    expect(copies()).toEqual([expect.stringMatching(/\.meetmind$/)]);
    expect(JSON.stringify(await pc.page().evaluate(async () => [await window.meetmind.config.get(), await window.meetmind.backup.autoStatus()]))).not.toContain(PASSWORD);

    await answerPicker(other, copies()[0]);
    await openStorage(other);
    await other.button('Restore…').click();
    await other.dialog().getByLabel('Password', { exact: true }).fill(PASSWORD);
    await other.dialog().getByRole('button', { name: 'Open backup' }).click();
    await other.dialog().getByRole('button', { name: 'Add 2 meetings' }).click();
    await see(other, /Added 2 meetings/);
    expect((await other.session(id)).notes).toEqual((await pc.session(id)).notes);
    expect(await other.page().evaluate(() => window.meetmind.config.get())).toMatchObject({ assemblyAiApiKey: KEY, autoBackupFolder: '' });
  });

  it('still backs up here while the folder is away, and catches up', async () => {
    fs.renameSync(cloud(), inProfile('unplugged'));
    const count = backups().length;
    await backUpNow();
    await see(pc, 'Backed up on this computer, but not to your folder.');
    await see(pc, /The folder can’t be found/);
    await pc.shot('folder-missing');
    expect(backups()).toHaveLength(count + 1);
    expect(fs.existsSync(cloud())).toBe(false);

    fs.renameSync(inProfile('unplugged'), cloud());
    await backUpNow();
    await see(pc, 'Backed up here and to your folder.');
    expect(copies()).toHaveLength(2);

    await pc.button('Delete automatic backups').click();
    await pc.dialog().getByRole('button', { name: 'Delete backups' }).click();
    await see(pc, 'Deleted the automatic backups.');
    expect(backups()).toEqual([]);
    expect(copies()).toEqual([]);
    expect(await pc.sessions()).toHaveLength(2);
  });

  it('keeps a change it can’t save, says so, and saves it later', async () => {
    const rename = (to: string) => pc.page().evaluate(([meeting, name]) => window.meetmind.sessions.rename(meeting, name), [id, to]);
    // Another program in the middle of writing to the file, as a sync or backup tool could be.
    const tool = new DatabaseSync(inProfile('meetmind.db'));
    const savedTitle = () => tool.prepare('SELECT title FROM sessions WHERE id = ?').get(id)?.title;
    const { title: before } = await pc.session(id);
    tool.exec('BEGIN IMMEDIATE');
    try {
      await rename('Renamed while locked');
      const bar = pc.page().getByRole('alert').filter({ hasText: 'Not saved yet' });
      await bar.getByText(/Another program is using the file/).waitFor();
      expect((await pc.session(id)).title).toBe('Renamed while locked');
      expect(savedTitle()).toBe(before);
      await pc.nav('Dashboard');
      for (const theme of ['dark', 'light'] as const) {
        await pc.page().evaluate((to) => document.documentElement.classList.toggle('dark', to === 'dark'), theme);
        await pc.shot(`not-saved-${theme}`);
      }
      await pc.main().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible())?.setSize(800, 600));
      await pc.shot('not-saved-small');
      await pc.main().evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible())?.setSize(1100, 720));
      await bar.getByRole('button', { name: 'Try again' }).click();
      await pc.page().waitForTimeout(1000);
      expect(await bar.count()).toBe(1);

      tool.exec('ROLLBACK');
      await bar.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => bar.count()).toBe(0);
      expect(savedTitle()).toBe('Renamed while locked');
    } finally {
      tool.close();
    }
  });
});
