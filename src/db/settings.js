// Values kept in the app_settings table, one row per key.
import { saveDbToBrowser } from '../dbStorage.js';
import { bootstrapSchema } from '../dbQueries.js';
import { binds, queryRows } from './sql.js';

/** The stored text for `key`, or null. */
export async function readSetting(db, key) {
  await bootstrapSchema(db);
  const [row] = await queryRows(db, 'SELECT value FROM app_settings WHERE key = ?;', binds(key));
  return row ? row.value : null;
}

/** Stores `value` (text) under `key`; null removes it. Saves the database. */
export async function writeSetting(db, key, value) {
  await bootstrapSchema(db);
  if (value === null || value === undefined) await db.exec('DELETE FROM app_settings WHERE key = ?;', binds(key));
  else {
    await db.exec(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;',
      binds(key, String(value)),
    );
  }
  await saveDbToBrowser(db);
}

/** The JSON stored under `key`, or `fallback` when there's none or it doesn't parse. */
export async function readJsonSetting(db, key, fallback = null) {
  const text = await readSetting(db, key);
  if (text === null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** Stores `value` as JSON under `key`; null removes it. */
export const writeJsonSetting = (db, key, value) => writeSetting(db, key, value === null ? null : JSON.stringify(value));
