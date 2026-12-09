import initSqlJs from 'sql.js';
// Bundled from the installed package so the wasm always matches the sql.js version.
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { createSqlEngine } from './sqlEngine.js';

let engine = null;

const ensureEngine = async () => {
  if (!engine) {
    engine = createSqlEngine(await initSqlJs({ locateFile: () => sqlWasmUrl }));
  }
  return engine;
};

const postSuccess = (id, data = {}, transfer = []) => {
  self.postMessage({ id, ok: true, data }, transfer);
};

const postError = (id, error) => {
  self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
};

self.onmessage = async (event) => {
  const { id, action, payload } = event.data || {};

  try {
    if (!id || !action) {
      throw new Error('Invalid worker message payload.');
    }

    const sql = await ensureEngine();

    if (action === 'init') {
      sql.open(payload?.buffer ? new Uint8Array(payload.buffer) : null);
      postSuccess(id, { ready: true, loaded: Boolean(payload?.buffer) });
      return;
    }

    if (action === 'new') {
      sql.open(null);
      postSuccess(id, { ready: true });
      return;
    }

    if (action === 'load') {
      if (!payload?.buffer) {
        throw new Error('Missing SQLite file buffer.');
      }
      sql.open(new Uint8Array(payload.buffer));
      postSuccess(id, { loaded: true });
      return;
    }

    if (action === 'exec') {
      postSuccess(id, { results: sql.exec(payload?.sql, payload?.params) });
      return;
    }

    if (action === 'export') {
      const bytes = await sql.export();
      postSuccess(id, { bytes }, [bytes.buffer]);
      return;
    }

    throw new Error(`Unsupported action: ${action}`);
  } catch (error) {
    postError(id, error);
  }
};
