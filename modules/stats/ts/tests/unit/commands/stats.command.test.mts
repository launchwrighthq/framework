import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { col, DB, type Db, migrate, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer } from '@launchwrighthq/kernel';
import { fakeClock, tmpDir } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { integer, text, timestamp } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import statsCommand from '../../../src/commands/stats.command.mts';
import { PostgresStatsDriver } from '../../../src/drivers/stats/postgres.mts';
import { statsTables } from '../../../src/schema/index.mts';
import { count, rollupOf, sum } from '../../../src/services/declare.mts';
import { StatsEngine } from '../../../src/services/engine.mts';
import { physicalTable, triggerName } from '../../../src/services/triggers.mts';
import { STATS } from '../../../src/tokens.mts';
import { HOUR_MS } from '../../../src/services/types.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const MIGRATIONS = 'db/migrations';

const cmdOrders = table('app', 'cmd_orders', {
  id: col.id(),
  tenantId: col.tenantId(),
  plan: text(),
  amountCents: integer(),
  paidAt: timestamp({ withTimezone: true, mode: 'date' }),
});

const orders = (key = 'orders') =>
  rollupOf(cmdOrders, { key, at: cmdOrders.paidAt, dims: { plan: cmdOrders.plan }, measures: { paid: count(), revenue: sum(cmdOrders.amountCents) } });

let db: Db;
let cwd: string;
let out: string[];
let err: string[];

// A database per test: `migrate` records each file name once, and each test writes its own folder.
beforeEach(async () => {
  db = await createTestDb([...statsTables, cmdOrders]);
  cwd = await tmpDir();
  out = [];
  err = [];
});
afterEach(async () => {
  await db.close();
});

async function dbNow(): Promise<Date> {
  const [row] = (await db.execute(sql`select now() as now`)).rows as Array<{ now: string | Date }>;
  return new Date(row?.now ?? '');
}

/** An engine on the database time, so the run and the triggers agree on which hour is old. */
async function engineWith(...keys: string[]): Promise<StatsEngine> {
  const driver = new PostgresStatsDriver();
  const engine = new StatsEngine({ db, clock: fakeClock((await dbNow()).toISOString()), driver: () => driver, defaultDriver: 'postgres', maxDimValues: 1000 });
  for (const key of keys) engine.register(orders(key));
  return engine;
}

async function lw(engine: StatsEngine, ...args: string[]): Promise<number> {
  const app = createContainer();
  app.instance(DB, db);
  app.instance(STATS, engine);
  return statsCommand.run(args, { app, cwd, config: { db: { migrations: MIGRATIONS } }, out: (l) => out.push(l), err: (l) => err.push(l) });
}

async function migrationTexts(): Promise<string[]> {
  const dir = join(cwd, MIGRATIONS);
  return Promise.all((await readdir(dir)).sort().map((f) => readFile(join(dir, f), 'utf8')));
}

describe('lw stats triggers', () => {
  it('writes one migration with the marker and the install text of each rollup', async () => {
    const engine = await engineWith('orders');
    const rollup = engine.source('orders') as ReturnType<typeof orders>;
    const t = rollup.triggerSql(db);
    expect(await lw(engine, 'triggers')).toBe(0);
    expect(out).toEqual([`wrote ${MIGRATIONS}/0000_stats_triggers.sql`]);
    const [text] = await migrationTexts();
    expect(text).toContain(`-- stats-trigger orders ${t.hash} ${physicalTable(db, cmdOrders)}\n${t.install}`);
  });

  it('installs triggers that the engine reads as current after the migration', async () => {
    const engine = await engineWith('orders-live');
    await lw(engine, 'triggers');
    await migrate(db, join(cwd, MIGRATIONS));
    expect(await engine.triggerState(engine.source('orders-live'))).toBe('ok');
  });

  it('prints no trigger change on a second run', async () => {
    const engine = await engineWith('orders');
    await lw(engine, 'triggers');
    out = [];
    expect(await lw(engine, 'triggers')).toBe(0);
    expect(out).toEqual(['no trigger change']);
    expect(await migrationTexts()).toHaveLength(1);
  });

  it('exits 1 with --check while a migration is owed, and 0 after the write', async () => {
    const engine = await engineWith('orders', 'refunds');
    expect(await lw(engine, 'triggers', '--check')).toBe(1);
    expect(err).toEqual(['stats.triggers.pending: orders, refunds. Run lw stats triggers, then lw db migrate.']);
    await expect(readdir(join(cwd, MIGRATIONS))).rejects.toMatchObject({ code: 'ENOENT' });
    await lw(engine, 'triggers');
    expect(await lw(engine, 'triggers', '--check')).toBe(0);
  });

  it('writes the drop text for a rollup that no provider registers any more', async () => {
    await lw(await engineWith('orders', 'refunds'), 'triggers');
    out = [];
    const target = physicalTable(db, cmdOrders);
    expect(await lw(await engineWith('orders'), 'triggers')).toBe(0);
    expect(out).toEqual([`wrote ${MIGRATIONS}/0001_stats_triggers.sql`]);
    const second = (await migrationTexts())[1] ?? '';
    expect(second).toContain(`-- stats-trigger refunds dropped ${target}`);
    for (const event of ['ins', 'upd', 'del'] as const) {
      expect(second).toContain(`drop trigger if exists ${triggerName('refunds', event)} on ${target}`);
      expect(second).toContain(`drop function if exists ${triggerName('refunds', event)}()`);
    }
    expect(second).not.toContain('stats-trigger orders');
    expect(await lw(await engineWith('orders'), 'triggers', '--check')).toBe(0);
  });
});

describe('lw stats status', () => {
  it('prints a header and one row per registered source', async () => {
    const engine = await engineWith('orders', 'refunds');
    expect(await lw(engine, 'status')).toBe(0);
    expect(out[0]?.split(/\s{2,}/)).toEqual(['key', 'kind', 'driver', 'last run', 'rows', 'ms', 'complete', 'covered from', 'trigger', 'warnings']);
    expect(out.slice(1).map((l) => l.split(/\s+/))).toEqual([
      ['orders', 'declared', 'postgres', '-', '0', '0', 'no', '-', 'missing', '0'],
      ['refunds', 'declared', 'postgres', '-', '0', '0', 'no', '-', 'missing', '0'],
    ]);
  });

  it('prints the status as JSON with --json', async () => {
    const engine = await engineWith('orders');
    expect(await lw(engine, 'status', '--json')).toBe(0);
    expect(JSON.parse(out.join('\n'))).toEqual(JSON.parse(JSON.stringify(await engine.status())));
  });
});

describe('lw stats run', () => {
  it('runs one source and prints its report', async () => {
    const engine = await engineWith('orders-run');
    await lw(engine, 'triggers');
    await migrate(db, join(cwd, MIGRATIONS));
    await db.insert(cmdOrders).values({ tenantId: T1, plan: 'pro', amountCents: 500, paidAt: new Date((await dbNow()).getTime() - 3 * HOUR_MS) });
    out = [];
    expect(await lw(engine, 'run', 'orders-run')).toBe(0);
    const [status] = await engine.status();
    expect(status?.rows).toBeGreaterThan(0);
    expect(out).toEqual([`orders-run: ${status?.rows} rows in ${status?.ms} ms, ${status?.complete ? 'complete' : 'backfilling'}, covered from ${status?.coveredFrom?.toISOString()}`]);
  });

  it('fails with stats.run.failed when a source has no trigger', async () => {
    const engine = await engineWith('orders-bare');
    expect(await lw(engine, 'run')).toBe(1);
    expect(err[0]).toMatch(/^lw stats: stats\.run\.failed: Stats sources failed: orders-bare\./);
  });

  it('prints the usage for an unknown subcommand', async () => {
    expect(await lw(await engineWith(), 'nope')).toBe(2);
    expect(err[0]).toBe('lw stats: unknown subcommand nope');
  });
});
