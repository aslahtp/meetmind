// Kills a process while it saves, as a crash or the system would, and checks what is left. CI runs
// this on Windows, macOS and Linux; MEETMIND_KILLS=200 gives it a longer run.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { openDatabase } from '../electron/db/open-database';
import { openFile } from '../electron/db/sqlite';

const KILLS = Number(process.env.MEETMIND_KILLS || 10);
const TSX = pathToFileURL(require.resolve('tsx')).href;

/** Resolves to the last save the process confirmed before it was killed. */
function saveUntilKilled(file: string) {
  return new Promise<number>((resolve, reject) => {
    const saver = spawn(process.execPath, ['--import', TSX, path.join(__dirname, 'helpers/saver.ts'), file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let errors = '';
    saver.stderr.on('data', (data) => { errors += data; });
    saver.stdout.on('data', (data) => {
      if (!output) setTimeout(() => saver.kill('SIGKILL'), Math.random() * 60);
      output += data;
    });
    saver.on('error', reject);
    saver.on('close', () => {
      const confirmed = output.split('\n').slice(0, -1).map(Number);   // the last line may be cut off
      if (confirmed.length === 0) reject(new Error(errors || 'it saved nothing'));
      else resolve(confirmed[confirmed.length - 1]);
    });
  });
}

it('never loses a confirmed save or half saves one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-kill-'));
  const file = path.join(dir, 'meetmind.db');
  let interrupted = 0;
  try {
    const db = openFile(file);
    db.run('CREATE TABLE meetings (id TEXT PRIMARY KEY, n INTEGER, text TEXT)');
    for (const id of ['a', 'b', 'c']) db.run('INSERT INTO meetings VALUES (?, 0, ?)', id, '');
    db.close();
    for (let i = 0; i < KILLS; i++) {
      const confirmed = await saveUntilKilled(file);
      if (fs.statSync(`${file}-journal`, { throwIfNoEntry: false })?.size) interrupted += 1;
      const opened = openDatabase(file);
      if (!('database' in opened)) throw new Error(`kill ${i}: ${opened.detail}`);
      const rows = opened.database.all('SELECT n, text FROM meetings');
      opened.database.close();
      const n = Number(rows[0].n);
      expect(n, `kill ${i}`).toBeGreaterThanOrEqual(confirmed);
      expect(rows.every((row) => row.n === n && row.text === String(n).repeat(60_000)), `kill ${i}: every row is from the same save`).toBe(true);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  if (process.env.MEETMIND_KILLS) process.stderr.write(`${KILLS} kills, ${interrupted} of them in the middle of a save\n`);
}, 20_000 + KILLS * 3000);
