// Run by databaseKill.test.ts as a process of its own: saves over and over until it is killed.
import { openFile } from '../../electron/db/sqlite';

const db = openFile(process.argv[2]);
const start = Number(db.get('SELECT MAX(n) AS n FROM meetings')?.n);
for (let n = start + 1; ; n++) {
  const text = String(n).repeat(60_000);
  db.transaction(() => {
    for (const id of ['a', 'b', 'c']) db.run('UPDATE meetings SET n = ?, text = ? WHERE id = ?', n, text, id);
  });
  process.stdout.write(`${n}\n`);
}
