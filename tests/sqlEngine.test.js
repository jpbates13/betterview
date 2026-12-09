import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { createSqlEngine } from '../src/workers/sqlEngine.js';

const SQL = await initSqlJs();
const rowsOf = (engine, sql) => engine.exec(sql)[0]?.values ?? [];

describe('sql engine', () => {
  it('holds an export asked for mid-transaction until the transaction ends', async () => {
    const engine = createSqlEngine(SQL);
    engine.open(null);
    engine.exec('CREATE TABLE t (x);');
    engine.exec('BEGIN TRANSACTION;');
    engine.exec('INSERT INTO t VALUES (1);');

    let exported = null;
    const pending = engine.export().then((bytes) => { exported = bytes; });
    await Promise.resolve();
    expect(exported).toBeNull();

    // Without the wait, export() would have rolled the first insert back and this COMMIT would fail.
    engine.exec('INSERT INTO t VALUES (2);');
    engine.exec('COMMIT;');
    await pending;

    expect(rowsOf(engine, 'SELECT x FROM t ORDER BY x;')).toEqual([[1], [2]]);
    const copy = new SQL.Database(exported);
    expect(copy.exec('SELECT x FROM t ORDER BY x;')[0].values).toEqual([[1], [2]]);
  });

  it('releases a waiting export after a rollback', async () => {
    const engine = createSqlEngine(SQL);
    engine.open(null);
    engine.exec('CREATE TABLE t (x);');
    engine.exec('BEGIN;');
    engine.exec('INSERT INTO t VALUES (1);');
    const pending = engine.export();
    engine.exec('ROLLBACK;');
    const copy = new SQL.Database(await pending);
    expect(copy.exec('SELECT COUNT(*) FROM t;')[0].values).toEqual([[0]]);
  });

  it('exports straight away outside a transaction', async () => {
    const engine = createSqlEngine(SQL);
    engine.open(null);
    engine.exec('CREATE TABLE t (x);');
    const copy = new SQL.Database(await engine.export());
    expect(copy.exec("SELECT name FROM sqlite_master WHERE type = 'table';")[0].values).toEqual([['t']]);
  });
});
