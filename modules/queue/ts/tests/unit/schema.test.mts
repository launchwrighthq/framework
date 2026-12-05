import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, collectSnapshot, type Db, diffSnapshots, EMPTY_SNAPSHOT } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { jobs } from '../../src/index.mts';
import { effects, pauses } from '../../src/schema.mts';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const contract = JSON.parse(readFileSync(`${root}contracts/jobs/table.json`, 'utf8')) as {
  required: string[];
  properties: Record<string, { 'x-sql': { type: string; nullable: boolean; default?: string } }>;
  'x-indexes': Array<{ name: string; columns: string[]; unique?: boolean; where?: string }>;
};
const SQL_TYPE: Record<string, string> = { timestamptz: 'timestamp with time zone' };

describe('queue schema', () => {
  it('the job table has the columns of contracts/jobs/table.json', () => {
    const [table] = buildSnapshot([jobs]).tables;
    expect(table?.name).toBe('queue_jobs');
    const columns = new Map(table?.columns.map((c) => [c.name, c]));
    expect([...columns.keys()].sort()).toEqual([...contract.required].sort());
    for (const [name, prop] of Object.entries(contract.properties)) {
      const col = columns.get(name);
      const sql = prop['x-sql'];
      expect(col?.type, name).toBe(SQL_TYPE[sql.type] ?? sql.type);
      expect(col?.notNull, name).toBe(!sql.nullable);
    }
    const defaults = Object.entries(contract.properties).filter(([, prop]) => prop['x-sql'].default !== undefined);
    expect(defaults.map(([name]) => [name, columns.get(name)?.default])).toEqual(defaults.map(([name, prop]) => [name, prop['x-sql'].default]));
  });

  it('lw db schema reads the module schema without an unsupported feature', async () => {
    const snapshot = await collectSnapshot([fileURLToPath(new URL('../../src/schema.mts', import.meta.url))]);
    expect(snapshot.tables.map((t) => t.name).sort()).toEqual([
      'queue_effects',
      'queue_inbound',
      'queue_jobs',
      'queue_outbox',
      'queue_outbox_deliveries',
      'queue_pauses',
      'queue_schedules',
    ]);
    const inbound = snapshot.tables.find((t) => t.name === 'queue_inbound');
    expect(inbound?.primaryKey).toEqual(['source', 'external_id']);
  });

  it('the job table declares the partial indexes of the contract, named after the table', () => {
    const [table] = buildSnapshot([jobs]).tables;
    for (const index of contract['x-indexes'].filter((i) => i.name !== 'jobs_tenant')) {
      const found = table?.indexes.find((i) => i.name === `queue_${index.name}`);
      expect(found, index.name).toBeDefined();
      expect(found?.columns).toEqual(index.columns.map((c) => c.replace(/ DESC$/, '')));
      expect(found?.desc ?? []).toEqual(index.columns.filter((c) => c.endsWith(' DESC')).map((c) => c.replace(/ DESC$/, '')));
      expect(found?.unique).toBe(index.unique ?? false);
      // The contract writes SQL key words in upper case and bare names; the snapshot quotes names.
      expect(found?.where?.replaceAll('"', '').toLowerCase()).toBe(index.where?.toLowerCase());
    }
    const renamed = buildSnapshot([jobs], { queue: { jobs: 'work' } }).tables[0];
    expect(renamed?.indexes.filter((i) => i.where !== undefined).map((i) => i.name)).toEqual(['work_claim', 'work_lease', 'work_dedupe', 'work_ended']);
  });

  it('the effect ledger has the columns of spec 2.3.3 and one row per name and key', () => {
    const [table] = buildSnapshot([effects]).tables;
    expect(table?.name).toBe('queue_effects');
    expect(table?.columns.map((c) => [c.name, c.type, c.notNull])).toEqual([
      ['id', 'uuid', true],
      ['job_id', 'uuid', false],
      ['name', 'text', true],
      ['key', 'text', true],
      ['state', 'text', true],
      ['policy', 'text', true],
      ['payload', 'jsonb', true],
      ['result', 'jsonb', false],
      ['last_error', 'text', false],
      ['calls', 'integer', true],
      ['checks', 'integer', true],
      ['next_check_at', 'timestamp with time zone', false],
      ['holder', 'text', false],
      ['created_at', 'timestamp with time zone', true],
      ['submitted_at', 'timestamp with time zone', false],
      ['settled_at', 'timestamp with time zone', false],
    ]);
    const key = table?.indexes.find((i) => i.name === 'queue_effects_key');
    expect([key?.columns, key?.unique]).toEqual([['name', 'key'], true]);
    const reconcile = table?.indexes.find((i) => i.name === 'queue_effects_reconcile');
    expect([reconcile?.columns, reconcile?.where?.replaceAll('"', '')]).toEqual([['next_check_at'], "state = 'uncertain'"]);
    const renamed = buildSnapshot([effects], { queue: { effects: 'ledger' } }).tables[0];
    expect(renamed?.indexes.map((i) => i.name).sort()).toEqual(['ledger_job', 'ledger_key', 'ledger_reconcile', 'ledger_settled']);
  });

  it('the kind pause table keys each row by its kind pattern', () => {
    const [table] = buildSnapshot([pauses]).tables;
    expect(table?.name).toBe('queue_pauses');
    expect(table?.columns.map((c) => [c.name, c.notNull, c.primaryKey])).toEqual([
      ['pattern', true, true],
      ['actor_id', true, false],
      ['reason', true, false],
      ['created_at', true, false],
    ]);
  });
});

describe('queue schema migration', () => {
  let db: Db | undefined;
  afterEach(async () => {
    await db?.close();
  });

  it('migrates a v0.3 job table with nullable state_data and affinity columns only', async () => {
    const next = buildSnapshot([jobs]);
    const [table] = next.tables;
    const before = { ...next, tables: [{ ...table, columns: table?.columns.filter((c) => !['state_data', 'affinity'].includes(c.name)) }] } as typeof next;
    const statements = await diffSnapshots(before, next);
    expect(statements).toEqual(['ALTER TABLE "queue_jobs" ADD COLUMN "state_data" jsonb;', 'ALTER TABLE "queue_jobs" ADD COLUMN "affinity" text;']);
    db = await createTestDb();
    for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, before)) await db.execute(sql.raw(statement));
    await db.execute(sql.raw(`INSERT INTO "queue_jobs" ("id", "kind") VALUES (gen_random_uuid(), 'media.render')`));
    for (const statement of statements) await db.execute(sql.raw(statement));
    const rows = await db.execute(sql.raw('SELECT "kind", "state_data", "affinity" FROM "queue_jobs"'));
    expect((rows as unknown as { rows: unknown[] }).rows).toEqual([{ kind: 'media.render', state_data: null, affinity: null }]);
  });
});
