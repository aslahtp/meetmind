// Temporary: how long one saved change takes on each CI system, old saving against each SQLite mode.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import initSqlJs from 'sql.js';
import { writeFileAtomic } from '../electron/utils/atomic-file';

const SAVES = 25;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-bench-'));
const median = (times: number[]) => [...times].sort((a, b) => a - b)[times.length >> 1];
const time = (save: (i: number) => void) => {
  const times = Array.from({ length: SAVES }, (_, i) => { const t = performance.now(); save(i); return performance.now() - t; });
  return `median ${median(times).toFixed(1)} ms, slowest ${Math.max(...times).toFixed(1)} ms`;
};

async function main() {
  const SQL = await initSqlJs();
  console.log(`BENCH ${process.platform} ${process.arch} node ${process.version} sqlite ${process.versions.sqlite} ${os.cpus().length} cpus`);
  for (const count of [20, 500]) {
    const db = new SQL.Database();
    db.run('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, transcript TEXT)');
    for (let i = 0; i < count; i++) db.run('INSERT INTO sessions VALUES (?, ?, ?)', [`m${i}`, 'Meeting', `${i} we agreed on the roadmap `.repeat(2300)]);
    const bytes = db.export();
    const file = path.join(dir, 'old.db');
    writeFileAtomic(file, bytes);
    const label = `BENCH ${process.platform} ${count} meetings (${(bytes.length / 1e6).toFixed(1)} MB)`;
    console.log(`${label} sql.js 4.27.0: ${time((i) => { db.run('UPDATE sessions SET title = ? WHERE id = ?', [`T${i}`, 'm3']); writeFileAtomic(file, db.export()); })}`);
    db.close();
    for (const [journal, sync] of [['DELETE', 'FULL'], ['TRUNCATE', 'FULL'], ['PERSIST', 'FULL'], ['PERSIST', 'NORMAL'], ['WAL', 'FULL'], ['DELETE', 'FULL']]) {
      const copy = path.join(dir, `${journal}-${sync}-${count}-${Math.random()}.db`);
      fs.writeFileSync(copy, bytes);
      const one = new DatabaseSync(copy);
      one.exec(`PRAGMA journal_mode = ${journal}; PRAGMA synchronous = ${sync}; PRAGMA fullfsync = ON`);
      const update = (i: number) => one.prepare('UPDATE sessions SET title = ? WHERE id = ?').run(`T${i}`, 'm3');
      update(-1);
      console.log(`${label} ${journal} ${sync}: ${time(update)}`);
      one.close();
    }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

void main();
