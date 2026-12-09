// The `ratelimit.sweep` job on a store of the project: the store declares `sweep`, and the job
// finds it without a store name in the job.
import { dbProvider } from '@launchwrighthq/db';
import { httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { type JobContext, leader, queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeRateStoreDriver, RATE_STORES, ratelimitProvider, type SweepOptions } from '../../../src/index.mts';
import { SWEEP, sweepJob } from '../../../src/jobs/sweep.job.mts';

const quiet = jsonLogger({ write: () => undefined });
const NOW = 1_800_000_000_000;
const opened: App[] = [];

/** A fixture store with no built-in name that keeps expired buckets until a sweep. */
class SweptStore extends FakeRateStoreDriver {
  readonly sweeps: Array<{ now: number; batch: number | undefined }> = [];

  async sweep(now: number, opts: SweepOptions = {}): Promise<number> {
    this.sweeps.push({ now, batch: opts.batch });
    return 4;
  }
}

/** An app whose ratelimit store is the fixture store `swept`, with db and queue bound. */
async function sweptApp(): Promise<{ app: App; store: SweptStore }> {
  const store = new SweptStore();
  const fixture = provider({
    name: 'swept-fixture',
    requires: ['kernel'],
    register(app) {
      app.get(RATE_STORES).extend('swept', () => store);
    },
  });
  const app = createApp({
    providers: [httpProvider, fixedSizingProvider, dbProvider, queueProvider, ratelimitProvider, fixture],
    config: {
      ratelimit: { store: 'swept', sweep: { batch: 7 }, policies: { p: { limit: 1, window: '1m' } } },
      db: { driver: 'pglite' },
      queue: { outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
    },
    logger: quiet,
  });
  opened.push(app);
  app.instance(CLOCK, fakeClock(new Date(NOW).toISOString()));
  await app.boot();
  return { app, store };
}

afterEach(async () => {
  for (const app of opened.splice(0)) await app.shutdown();
});

describe('sweepJob', () => {
  it('schedules the sweep for a store of the project that declares sweep', async () => {
    await sweptApp();
    expect(registeredSchedules().map((s) => s.name)).toContain(SWEEP);
  });

  it('sweeps each store in use that declares sweep with the configured batch', async () => {
    const { app, store } = await sweptApp();
    const lines: string[] = [];
    const ctx = { container: app, signal: new AbortController().signal, log: jsonLogger({ write: (l: string) => lines.push(l) }) } as unknown as JobContext;
    await sweepJob({ leader }).handle(undefined, ctx);
    expect(store.sweeps).toEqual([{ now: NOW, batch: 7 }]);
    expect(lines.join('\n')).toContain('"deleted":4');
  });
});
