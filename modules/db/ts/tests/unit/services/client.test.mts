import type { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { jsonLogger } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { dbConfig, PG_TIMEOUT_DEFAULTS } from '../../../src/config.mts';
import { type Db, openDb, pgPoolConfig, withTimeoutDefaults } from '../../../src/services/client.mts';

describe('pgPoolConfig', () => {
  it('keeps the url as it is without a schema', () => {
    expect(pgPoolConfig('postgresql://u:p@127.0.0.1:5432/app?options=-c%20lock_timeout%3D15s', [])).toEqual({
      connectionString: 'postgresql://u:p@127.0.0.1:5432/app?options=-c%20lock_timeout%3D15s',
    });
  });

  it('keeps the url options before the search path of a schema', () => {
    expect(pgPoolConfig('postgresql://u:p@127.0.0.1:5432/app?options=-c%20lock_timeout%3D15s&sslmode=disable', ['-c', 'search_path=run_a'])).toEqual({
      connectionString: 'postgresql://u:p@127.0.0.1:5432/app?sslmode=disable',
      options: '-c lock_timeout=15s -c search_path=run_a',
    });
  });

  it('gives only the search path when the url has no options', () => {
    expect(pgPoolConfig('postgresql://u:p@127.0.0.1:5432/app', ['-c', 'search_path=run_a'])).toEqual({
      connectionString: 'postgresql://u:p@127.0.0.1:5432/app',
      options: '-c search_path=run_a',
    });
  });

  it('sends the session settings as -c options before the search path', () => {
    const session = { statementTimeoutMs: 10_000, lockTimeoutMs: 5_000, idleInTransactionTimeoutMs: 60_000, applicationName: 'api' };
    expect(pgPoolConfig('postgresql://u:p@127.0.0.1:5432/app', ['-c', 'search_path=run_a'], { session })).toEqual({
      connectionString: 'postgresql://u:p@127.0.0.1:5432/app',
      options: `-c statement_timeout=${session.statementTimeoutMs} -c lock_timeout=${session.lockTimeoutMs} -c idle_in_transaction_session_timeout=${session.idleInTransactionTimeoutMs} -c search_path=run_a`,
      application_name: session.applicationName,
    });
  });

  it('maps the pool settings to the node-postgres pool fields', () => {
    const pool = { max: 20, min: 2, idleTimeoutMs: 60_000, connectTimeoutMs: 5_000, keepAlive: true, keepAliveDelayMs: 10_000 };
    expect(pgPoolConfig('postgresql://u:p@127.0.0.1:5432/app', [], { pool })).toEqual({
      connectionString: 'postgresql://u:p@127.0.0.1:5432/app',
      max: pool.max,
      min: pool.min,
      idleTimeoutMillis: pool.idleTimeoutMs,
      connectionTimeoutMillis: pool.connectTimeoutMs,
      keepAlive: pool.keepAlive,
      keepAliveInitialDelayMillis: pool.keepAliveDelayMs,
    });
  });

  it('bounds the connect, statement and idle-in-transaction times by default from config db', () => {
    const cfg = dbConfig.parse({ url: 'postgresql://u:p@127.0.0.1:5432/app' });
    const out = pgPoolConfig(cfg.url ?? '', [], withTimeoutDefaults(cfg));
    expect(out.connectionTimeoutMillis).toBe(PG_TIMEOUT_DEFAULTS.connectTimeoutMs);
    expect(out.options).toBe(
      `-c statement_timeout=${PG_TIMEOUT_DEFAULTS.statementTimeoutMs} -c idle_in_transaction_session_timeout=${PG_TIMEOUT_DEFAULTS.idleInTransactionTimeoutMs}`,
    );
  });

  it('gives the db.session schema the timeout defaults that Python DbSessionSettings carries', () => {
    const cfg = dbConfig.parse({ url: 'postgresql://u:p@127.0.0.1:5432/app' });
    expect([cfg.pool.connectTimeoutMs, cfg.session.statementTimeoutMs, cfg.session.idleInTransactionTimeoutMs]).toEqual([
      PG_TIMEOUT_DEFAULTS.connectTimeoutMs,
      PG_TIMEOUT_DEFAULTS.statementTimeoutMs,
      PG_TIMEOUT_DEFAULTS.idleInTransactionTimeoutMs,
    ]);
  });

  it('replaces the TLS parameters of the url with the ssl setting', () => {
    expect(pgPoolConfig('postgresql://u:p@db.example:5432/app?sslmode=require&application_name=x', [], { ssl: { verify: true, ca: 'PEM' } })).toEqual({
      connectionString: 'postgresql://u:p@db.example:5432/app?application_name=x',
      ssl: { rejectUnauthorized: true, ca: 'PEM' },
    });
  });
});

describe('openDb', () => {
  const opened: Db[] = [];
  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close();
  });

  it('logs an idle client error of the pool and keeps the process alive', () => {
    const lines: Array<Record<string, unknown>> = [];
    const log = jsonLogger({ write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) });
    const db = openDb({ driver: 'pg', url: 'postgresql://u@127.0.0.1:1/app', log });
    opened.push(db);
    const pool = (db.orm as unknown as { $client: EventEmitter }).$client;
    const message = 'Connection terminated unexpectedly';
    pool.emit('error', new Error(message));
    expect(lines).toEqual([expect.objectContaining({ level: 'error', msg: 'db.pool.error', error: message })]);
  });

  it('opens the pg pool with the default connect, statement and idle-in-transaction timeouts', () => {
    const db = openDb({ driver: 'pg', url: 'postgresql://u@127.0.0.1:1/app' });
    opened.push(db);
    const { options } = (db.orm as unknown as { $client: { options: { connectionTimeoutMillis?: number; options?: string } } }).$client;
    expect(options.connectionTimeoutMillis).toBe(PG_TIMEOUT_DEFAULTS.connectTimeoutMs);
    expect(options.options).toBe(
      `-c statement_timeout=${PG_TIMEOUT_DEFAULTS.statementTimeoutMs} -c idle_in_transaction_session_timeout=${PG_TIMEOUT_DEFAULTS.idleInTransactionTimeoutMs}`,
    );
  });

  it('opens a PGlite data folder whose parent folders are missing', async () => {
    // A fresh checkout has no .lw/qa/pglite folder, and the QA world opens a database folder in it.
    const dataDir = join(await tmpDir(), '.lw', 'qa', 'pglite', 'app_qa');
    const db = openDb({ driver: 'pglite', dataDir });
    opened.push(db);
    await db.execute(sql`select 1`);
    expect(existsSync(join(dataDir, 'PG_VERSION'))).toBe(true);
  });
});

describe('Db.reserve', () => {
  const opened: Db[] = [];
  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close();
  });

  it('gives the Db itself on PGlite and a no-op release', async () => {
    const db = openDb({ driver: 'pglite' });
    opened.push(db);
    const held = await db.reserve();
    expect(held.db).toBe(db);
    expect(held.lost).toBeUndefined();
    held.release();
    expect(await db.connection((conn) => Promise.resolve(conn))).toBe(db);
  });
});

describe('Db.afterCommit', () => {
  const opened: Db[] = [];
  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close();
  });

  function pglite(): Db {
    const db = openDb({ driver: 'pglite' });
    opened.push(db);
    return db;
  }

  it('runs the callback at once outside a transaction', async () => {
    const db = pglite();
    const ran: string[] = [];
    await db.afterCommit(() => void ran.push('now'));
    expect(ran).toEqual(['now']);
  });

  it('runs the callback after the transaction commits', async () => {
    const db = pglite();
    const ran: string[] = [];
    await db.transaction(async (tx) => {
      await tx.afterCommit(() => void ran.push('after'));
      ran.push('inside');
    });
    expect(ran).toEqual(['inside', 'after']);
  });

  it('drops the callback when the transaction rolls back', async () => {
    const db = pglite();
    const ran: string[] = [];
    const failed = await db
      .transaction(async (tx) => {
        await tx.afterCommit(() => void ran.push('after'));
        throw new Error('roll back');
      })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(failed).toBeInstanceOf(Error);
    expect(ran).toEqual([]);
  });

  it('drops the callback of a savepoint that rolls back and keeps the outer one', async () => {
    const db = pglite();
    const ran: string[] = [];
    await db.transaction(async (tx) => {
      await tx.afterCommit(() => void ran.push('outer'));
      await tx
        .transaction(async (inner) => {
          await inner.afterCommit(() => void ran.push('inner'));
          throw new Error('roll back the savepoint');
        })
        .catch((e: unknown) => {
          if (!(e instanceof Error)) throw e;
        });
    });
    expect(ran).toEqual(['outer']);
  });

  it('runs the callback of a released savepoint at the outer commit', async () => {
    const db = pglite();
    const ran: string[] = [];
    await db.transaction(async (tx) => {
      await tx.transaction(async (inner) => {
        await inner.afterCommit(() => void ran.push('inner'));
      });
      ran.push('outer body');
    });
    expect(ran).toEqual(['outer body', 'inner']);
  });

  it('throws db.after_commit after the commit when a callback fails', async () => {
    const db = pglite();
    await db.execute(sql`create table t_after (id int)`);
    const failed = await db
      .transaction(async (tx) => {
        await tx.execute(sql`insert into t_after values (1)`);
        await tx.afterCommit(() => {
          throw new Error('listener down');
        });
      })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(failed).toMatchObject({ code: 'db.after_commit' });
    const rows = await db.execute(sql`select id from t_after`);
    expect(rows.rows).toEqual([{ id: 1 }]);
  });
});
