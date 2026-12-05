// The `gpu` cost source: the hosts of the gpu module, basis metered, the rule of CostMeter.monthly_summary.
import { DB, type Db, dbProvider } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { gpuHosts } from '@launchwrighthq/gpu/schema';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { costMinor, GpuCostSource, OPS_REPORT, opsProvider, periodOf } from '../../../../src/index.mts';
import { costContract } from '../../../../src/testing/index.mts';

const NOW = new Date('2026-11-11T12:00:00.000Z');
const OCTOBER = periodOf('2026-10', NOW);
const NOVEMBER = periodOf('2026-11', NOW);
const HOUR = 3_600_000;

type HostInsert = typeof gpuHosts.$inferInsert;

function host(id: string, provider: string, shape: string, priceMinor: number, createdAt: string, releasedAt: string | null, currency = 'USD'): HostInsert {
  return {
    id,
    label: `lw-${id}`,
    pool: 'speech',
    shape,
    provider,
    trust: 'trusted',
    priceMinor,
    currency,
    tokenDigest: 'x',
    services: ['speech.transcribe'],
    state: releasedAt ? 'released' : 'running',
    createdAt: new Date(createdAt),
    releasedAt: releasedAt ? new Date(releasedAt) : null,
  };
}

async function seededDb(): Promise<Db> {
  const db = await createTestDb();
  await createTables(db, [gpuHosts]);
  await db.insert(gpuHosts).values([
    // 2 h in October of a host that ran from 30 Sep 22:00 to 1 Oct 02:00 (the rest is September).
    host('h1', 'runpod', 'a100', 250, '2026-09-30T22:00:00Z', '2026-10-01T02:00:00Z'),
    // 10 h in October, released.
    host('h2', 'runpod', 'a100', 250, '2026-10-10T00:00:00Z', '2026-10-10T10:00:00Z'),
    // 30 min in October, 1/3 cent per second rounds half up per host.
    host('h3', 'vast', 'rtx4090', 40, '2026-10-20T00:00:00Z', '2026-10-20T00:30:00Z'),
    // A local host in EUR from 31 Oct 23:00 that still runs: 1 h in October, the rest in November.
    host('h4', 'local-docker', 'l4', 100, '2026-10-31T23:00:00Z', null, 'EUR'),
    // A host of September only.
    host('h5', 'runpod', 'a100', 250, '2026-09-01T00:00:00Z', '2026-09-02T00:00:00Z'),
  ]);
  return db;
}

const db = await seededDb();
afterAll(async () => {
  await db.close();
});

runContract(
  costContract({
    arrange: () => undefined,
    period: OCTOBER,
    failures: [],
    healthy: [
      { supplier: 'local-docker', item: 'gpu l4, 60.00 machine-minutes', amount: { minor: 100, currency: 'EUR' }, period: '2026-10', basis: 'metered' },
      { supplier: 'runpod', item: 'gpu a100, 720.00 machine-minutes', amount: { minor: 3000, currency: 'USD' }, period: '2026-10', basis: 'metered' },
      { supplier: 'vast', item: 'gpu rtx4090, 30.00 machine-minutes', amount: { minor: 20, currency: 'USD' }, period: '2026-10', basis: 'metered' },
    ],
  }),
  () => new GpuCostSource({}, db, () => NOW),
);

describe('GpuCostSource', () => {
  it('counts a live host up to now in the running month', async () => {
    const lines = await new GpuCostSource({}, db, () => NOW).lines(NOVEMBER);
    // 1 Nov 00:00 to 11 Nov 12:00 is 252 h at 1.00 EUR.
    expect(lines).toEqual([{ supplier: 'local-docker', item: 'gpu l4, 15120.00 machine-minutes', amount: { minor: 25_200, currency: 'EUR' }, period: '2026-11', basis: 'metered' }]);
  });

  it('reports only the providers it names', async () => {
    const lines = await new GpuCostSource({ providers: ['local-docker', 'vast'] }, db, () => NOW).lines(OCTOBER);
    expect(lines.map((l) => l.supplier)).toEqual(['local-docker', 'vast']);
  });

  it('rounds half up per host, as the Python CostMeter does', () => {
    expect(costMinor(250, 2 * 3600)).toBe(500);
    expect(costMinor(40, 1800)).toBe(20);
    expect(costMinor(1, 1800)).toBe(1);
    expect(costMinor(1, 1799)).toBe(0);
    expect(costMinor(100, 0)).toBe(0);
  });

  it('a failed read rejects with ops.cost.read, so the report lists it as not priced', async () => {
    const closed = await seededDb();
    await closed.close();
    await expect(new GpuCostSource({}, closed).lines(OCTOBER)).rejects.toMatchObject({ code: 'ops.cost.read' });
  });

  it('is the ops.cost driver gpu of a booted app with db', async () => {
    const app = createApp({
      providers: [dbProvider, opsProvider],
      config: { db: { driver: 'pglite' }, ops: { cost: { drivers: { gpu: {} } } } },
      logger: jsonLogger({ write: () => undefined }),
    });
    await app.boot();
    await createTables(app.get(DB), [gpuHosts]);
    const month = new Date().toISOString().slice(0, 7);
    const start = new Date(`${month}-01T00:00:00Z`).getTime();
    await app.get(DB).insert(gpuHosts).values(host('h9', 'runpod', 'a100', 300, new Date(start).toISOString(), new Date(start + HOUR).toISOString()));
    const report = await app.get(OPS_REPORT).report(month);
    expect(report.lines.map((l) => [l.supplier, l.amount.minor, l.basis])).toEqual([['runpod', 300, 'metered']]);
    await app.shutdown();
  });
});
