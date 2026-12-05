import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, diffSnapshots, type Snapshot } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { gpuCostLedger, gpuHosts, gpuMachineStrikes, gpuProvider, gpuTables } from '../../src/index.mts';

/**
 * The snapshot of the gpu tables, as `lw db schema` writes it. The Python test
 * `py/tests/unit/test_tables.py` reads the same file and checks it against `gpu_tables()`.
 * Regenerate it from `buildSnapshot(gpuTables, {})` when the Drizzle tables change.
 */
const SNAPSHOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures', 'schema', 'snapshot.json');

describe('gpu schema', () => {
  let db: Awaited<ReturnType<typeof createTestDb>> | undefined;

  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  it('the db module snapshot of the Drizzle tables equals the fixture that Python checks', () => {
    const fixture = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as unknown;
    expect(buildSnapshot(gpuTables, {})).toEqual(fixture);
  });

  it('migrates the host table by adding three nullable code columns and dropping nothing', async () => {
    const current = buildSnapshot(gpuTables, {});
    const added = ['base', 'code', 'release'];
    const before: Snapshot = {
      ...current,
      tables: current.tables.map((t) => (t.name === 'gpu_hosts' ? { ...t, columns: t.columns.filter((c) => !added.includes(c.name)) } : t)),
    };
    expect(await diffSnapshots(before, current)).toEqual(added.map((name) => `ALTER TABLE "gpu_hosts" ADD COLUMN "${name}" text;`));
  });

  it('migrates the host table by adding the nullable service states column only', async () => {
    const current = buildSnapshot(gpuTables, {});
    const before: Snapshot = {
      ...current,
      tables: current.tables.map((t) => (t.name === 'gpu_hosts' ? { ...t, columns: t.columns.filter((c) => c.name !== 'service_states') } : t)),
    };
    expect(await diffSnapshots(before, current)).toEqual(['ALTER TABLE "gpu_hosts" ADD COLUMN "service_states" json;']);
  });

  it('migrates the host table by adding the nullable machine, owner and ready time columns only', async () => {
    const current = buildSnapshot(gpuTables, {});
    const added = ['provider_machine', 'provider_owner', 'ready_at'];
    const before: Snapshot = {
      ...current,
      tables: current.tables.map((t) => (t.name === 'gpu_hosts' ? { ...t, columns: t.columns.filter((c) => !added.includes(c.name)) } : t)),
    };
    expect(await diffSnapshots(before, current)).toEqual([
      'ALTER TABLE "gpu_hosts" ADD COLUMN "provider_machine" text;',
      'ALTER TABLE "gpu_hosts" ADD COLUMN "provider_owner" text;',
      'ALTER TABLE "gpu_hosts" ADD COLUMN "ready_at" timestamp with time zone;',
    ]);
  });

  it('takes a strike row and refuses a second row with the same id', async () => {
    db = await createTestDb(gpuTables);
    const at = new Date('2026-11-11T10:00:00Z');
    const strike = { id: 'h1', provider: 'vast', machine: '12', reason: 'no beat', at };
    await db.insert(gpuMachineStrikes).values(strike);
    await db.insert(gpuMachineStrikes).values({ ...strike, reason: 'slow start' }).onConflictDoNothing();
    expect(await db.select().from(gpuMachineStrikes)).toEqual([{ ...strike, owner: null, note: null, clearedAt: null }]);
  });

  it('creates both tables and takes a host row and a cost line', async () => {
    db = await createTestDb(gpuTables);
    const now = new Date('2026-11-11T10:00:00Z');
    await db.insert(gpuHosts).values({
      id: 'h1',
      label: 'lw-gpu-1',
      pool: 'speech',
      shape: 'a100-80',
      provider: 'fake',
      trust: 'trusted',
      priceMinor: 120,
      currency: 'EUR',
      tokenDigest: 'digest',
      services: ['speech.transcribe'],
      state: 'running',
      createdAt: now,
    });
    await db.insert(gpuCostLedger).values({ id: 'c1', at: now, kind: 'rent', hostId: 'h1', provider: 'fake', shape: 'a100-80', pool: 'speech', seconds: 1.5, amountMinor: 3, currency: 'EUR' });
    const [host] = await db.select().from(gpuHosts);
    expect(host).toMatchObject({ busy: 0, drain: false, services: ['speech.transcribe'], machineId: null, base: null, code: null, release: null });
    const [line] = await db.select().from(gpuCostLedger);
    expect(line).toMatchObject({ seconds: 1.5, amountMinor: 3 });
  });

  it('the provider boots and binds nothing', async () => {
    const app = createApp({ providers: [gpuProvider], config: { gpu: { anything: 'the Python side reads it' } } });
    await app.boot();
    expect(app.bindings().filter((b) => b.boundBy === 'gpu')).toEqual([]);
    await app.shutdown();
  });
});
