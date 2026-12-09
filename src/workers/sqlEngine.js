// The database behind the worker: one sql.js database and the actions the app sends it.
// Kept apart from the worker's message plumbing so tests can drive it directly.

// sql.js's export() closes and reopens the database, which silently rolls back an open
// transaction: the statements before it are lost and its COMMIT then fails. So an export
// asked for mid-transaction (an auto-save or Drive sync landing during an import) waits
// until that transaction ends. Transactions are opened and closed only by statements of
// their own (see inTransaction in db/sql.js).
const BEGINS = /^\s*BEGIN\b/i;
const ENDS = /^\s*(COMMIT|END|ROLLBACK)\b(?!\s+TO\b)/i;

export function createSqlEngine(SQL) {
  let db = null;
  let transactionOpen = false;
  let waitingExports = [];

  const exportBytes = () => db.export();

  const releaseExports = () => {
    const waiting = waitingExports;
    waitingExports = [];
    for (const { resolve, reject } of waiting) {
      try {
        resolve(exportBytes());
      } catch (error) {
        reject(error);
      }
    }
  };

  const setDatabase = (bytes) => {
    if (db) db.close();
    db = bytes ? new SQL.Database(bytes) : new SQL.Database();
    transactionOpen = false;
    releaseExports();
  };

  const requireDb = () => {
    if (!db) throw new Error('Database is not initialized.');
    return db;
  };

  return {
    /** Opens `bytes` (or a new empty database), replacing the current one. */
    open: setDatabase,

    exec(sql, params) {
      if (!sql || typeof sql !== 'string') throw new Error('Missing SQL statement.');
      const current = requireDb();
      try {
        const results = params ? current.exec(sql, params) : current.exec(sql);
        if (BEGINS.test(sql)) transactionOpen = true;
        return results;
      } finally {
        // A failed COMMIT or ROLLBACK still ends the wait.
        if (ENDS.test(sql)) {
          transactionOpen = false;
          releaseExports();
        }
      }
    },

    /** The database file's bytes, once no transaction is open. */
    export() {
      requireDb();
      if (!transactionOpen) return Promise.resolve(exportBytes());
      return new Promise((resolve, reject) => waitingExports.push({ resolve, reject }));
    },
  };
}
