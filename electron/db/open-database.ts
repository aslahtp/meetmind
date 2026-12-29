// Opens the meetings database and says whether it can be trusted. SQLite only finds some damage
// when it reads the damaged part, and takes an empty file for a new database, which would show up
// as every meeting having vanished.

import fs from 'fs';
import { errorMessage } from '../utils/errors';
import { isDamage, openFile, type Database } from './sqlite';

export type OpenedDatabase =
  | { database: Database }
  | { damage: 'empty' | 'damaged'; detail: string };

/** Throws when the file can't be read right now, e.g. a locked one, which says nothing about its contents. */
export function openDatabase(file: string): OpenedDatabase {
  if (fs.statSync(file).size === 0) return { damage: 'empty', detail: 'the file is empty' };
  let database: Database | null = null;
  try {
    database = openFile(file);
    const verdict = String(database.get('PRAGMA quick_check(1)')?.quick_check ?? 'no answer');
    if (verdict === 'ok') return { database };
    database.close();
    return { damage: 'damaged', detail: verdict };
  } catch (err) {
    try { database?.close(); } catch { /* it never opened */ }
    if (!isDamage(err)) throw err;
    return { damage: 'damaged', detail: errorMessage(err) };
  }
}
