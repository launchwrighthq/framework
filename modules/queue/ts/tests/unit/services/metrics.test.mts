// The queue gauges of the monitoring catalogue through the observe METRICS fake driver.
import { DB, type Db, dbProvider } from '@launchwrighthq/db';
import { createApp, jsonLogger, z } from '@launchwrighthq/kernel';
import { FakeMetricsDriver, METRICS, observeProvider, type Series } from '@launchwrighthq/observe';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeQueueDriver, type GaugeSink, job, PostgresQueueDriver, QUEUE, QueueMetrics, queueProvider } from '../../../src/index.mts';
import { createQueueTables, createQueueTestDb } from '../../../src/testing/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const HOUR = 3_600_000;

/** A sink that keeps the last value per `name{queue}`. */
function memorySink(): GaugeSink & { values: Map<string, number> } {
  const values = new Map<string, number>();
  return { values, gauge: (name, value, tags) => void values.set(`${name}{${tags?.queue ?? ''}}`, value) };
}

/** Two ready jobs of `metrics.alpha` (one due an hour ago), one delayed, and one dead `metrics.beta`. */
async function seed(driver: PostgresQueueDriver | FakeQueueDriver): Promise<void> {
  await driver.enqueue({ kind: 'metrics.alpha', payload: {}, tenantId: null, runAt: new Date(Date.now() - HOUR) });
  await driver.enqueue({ kind: 'metrics.alpha', payload: {}, tenantId: null });
  await driver.enqueue({ kind: 'metrics.alpha', payload: {}, tenantId: null, runAt: new Date(Date.now() + HOUR) });
  await driver.enqueue({ kind: 'metrics.beta', payload: {}, tenantId: null, maxAttempts: 1 });
  const [beta] = await driver.claim(['metrics.beta'], 'w', 30_000, 1);
  await driver.fail(beta?.id as string, 'boom');
}

const dbs: Db[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.close();
});

describe('stats() of the drivers', () => {
  it.each([
    ['postgres', async () => {
      const db = await createQueueTestDb();
      dbs.push(db);
      return new PostgresQueueDriver(db);
    }],
    ['fake', async () => new FakeQueueDriver()],
  ])('%s gives depth, the age of the oldest ready job and the dead count per kind', async (_name, make) => {
    const driver = await make();
    await seed(driver);
    const stats = await driver.stats();
    expect(stats.map((s) => [s.kind, s.depth, s.dead])).toEqual([
      ['metrics.alpha', 2, 0],
      ['metrics.beta', 0, 1],
    ]);
    expect(stats[0]?.oldestAgeSeconds).toBeGreaterThanOrEqual(3599);
    expect(stats[0]?.oldestAgeSeconds).toBeLessThan(3700);
    expect(stats[1]?.oldestAgeSeconds).toBe(0);
  });
});

describe('QueueMetrics', () => {
  it('sends the three gauges per kind with tag queue, and 0 for a registered kind with no job', async () => {
    const driver = new FakeQueueDriver();
    await seed(driver);
    const sink = memorySink();
    const metrics = new QueueMetrics({ driver, kinds: () => ['metrics.gamma', 'metrics.alpha'], sink: () => sink, intervalMs: 1000 });
    await metrics.send();
    expect(Object.fromEntries(sink.values)).toMatchObject({
      'queue.depth{metrics.alpha}': 2,
      'queue.dead{metrics.alpha}': 0,
      'queue.depth{metrics.beta}': 0,
      'queue.dead{metrics.beta}': 1,
      'queue.oldest.age.seconds{metrics.beta}': 0,
      'queue.depth{metrics.gamma}': 0,
      'queue.oldest.age.seconds{metrics.gamma}': 0,
      'queue.dead{metrics.gamma}': 0,
    });
    expect(sink.values.get('queue.oldest.age.seconds{metrics.alpha}')).toBeGreaterThanOrEqual(3599);
    expect(sink.values.size).toBe(9);
  });

  it('sends once per interval, and only from the holder of leader lock queue.metrics', async () => {
    const db = await createQueueTestDb();
    dbs.push(db);
    let now = 0;
    const sent: string[] = [];
    const make = (who: string) =>
      new QueueMetrics({ driver: new PostgresQueueDriver(db), kinds: () => ['metrics.alpha'], sink: () => ({ gauge: () => void sent.push(who) }), db, intervalMs: 30_000, now: () => now });
    const a = make('a');
    const b = make('b');
    expect(await a.tick()).toBe(true);
    expect(await b.tick()).toBe(false);
    expect(await a.tick()).toBe(false);
    now = 30_000;
    expect(await a.tick()).toBe(true);
    expect(sent).toEqual(['a', 'a', 'a', 'a', 'a', 'a']);
    await a.stop();
    now = 60_000;
    expect(await b.tick()).toBe(true);
    expect(b.leading).toBe(true);
    await b.stop();
  });
});

describe('queueProvider with observe', () => {
  const apps: Array<{ shutdown(): Promise<void> }> = [];
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.shutdown();
  });

  async function boot(queue: Record<string, unknown>, withObserve: boolean) {
    const app = createApp({
      providers: [dbProvider, ...(withObserve ? [observeProvider] : []), queueProvider],
      config: { db: { driver: 'pglite' }, observe: { metrics: { default: 'fake' } }, queue: { outbox: { transport: false, relay: false }, retention: { enabled: false }, ...queue } },
      logger: quiet,
    });
    apps.push(app);
    await app.boot();
    await createQueueTables(app.get(DB));
    return app;
  }

  it('a worker sends the gauges through the METRICS default driver on its maintenance pass', async () => {
    const app = await boot({}, true);
    const q = app.get(QUEUE);
    const def = job({ kind: 'metrics.provider_job', schema: z.object({ n: z.number() }), async handle() {} });
    q.register(def);
    await q.dispatch(def, { n: 1 });
    await q.dispatch(def, { n: 2 });
    const worker = q.worker({ concurrency: 1 });
    await worker.maintain();
    await worker.stop();
    const fake = app.get(METRICS).driver() as FakeMetricsDriver;
    await fake.flush();
    const gauges = fake.series.filter((s): s is Extract<Series, { type: 'gauge' }> => s.type === 'gauge' && s.tags.queue === def.kind);
    expect(gauges.map((s) => [s.name, s.value]).sort()).toEqual([
      ['queue.dead', 0],
      ['queue.depth', 2],
      ['queue.oldest.age.seconds', 0],
    ]);
  });

  it('sends nothing without observe or with metrics.enabled false', async () => {
    expect((await boot({}, false)).get(QUEUE).metrics()).toBeUndefined();
    expect((await boot({ metrics: { enabled: false } }, true)).get(QUEUE).metrics()).toBeUndefined();
    expect((await boot({ default: 'fake' }, true)).get(QUEUE).metrics()).toBeInstanceOf(QueueMetrics);
  });
});
