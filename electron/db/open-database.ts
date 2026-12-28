// Opens the meetings database and says whether it can be trusted. SQLite only finds some damage
// when it reads the damaged part, and takes an empty file for a new database, which would show up
// as every meeting having vanished.

import type initSqlJs from 'sql.js';
import { errorMessage } from '../utils/errors';

export type OpenedDatabase =
  | { database: initSqlJs.Database }
  | { damage: 'empty' | 'damaged'; detail: string };

export function openDatabase(SQL: initSqlJs.SqlJsStatic, bytes: Uint8Array): OpenedDatabase {
  if (bytes.length === 0) return { damage: 'empty', detail: 'the file is empty' };
  let database: initSqlJs.Database | null = null;
  try {
    database = new SQL.Database(bytes);
    const verdict = String(database.exec('PRAGMA quick_check(1)')[0]?.values[0]?.[0] ?? 'no answer');
    if (verdict === 'ok') return { database };
    database.close();
    return { damage: 'damaged', detail: verdict };
  } catch (err) {
    try { database?.close(); } catch { /* it never opened */ }
    return { damage: 'damaged', detail: errorMessage(err) };
  }
}
