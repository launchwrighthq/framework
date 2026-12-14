// On Postgres, where the leader lock is a real advisory lock: two replicas that run the hourly
// refresh at the same time call the rate source once.
import { createDb, DB, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { type Container, createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { standaloneContext } from '@launchwrighthq/queue';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeFxSource, FX, FxService, FxSourceManager, fxRates, fxRefreshJob } from '../../../src/index.mts';

const worker = await committedDb({ tables: [fxRates] });
const clock = fakeClock('2026-12-14T12:00:00Z');
const quiet = jsonLogger({ write: () => undefined });
const pools: Db[] = [];

afterEach(async () => {
  for (const db of pools.splice(0)) await db.close();
});

/** One replica: its own connection pool and service, on the shared source `fake`. */
async function replica(fake: FakeFxSource): Promise<Container> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  pools.push(db);
  const c = createContainer();
  c.instance(DB, db);
  const sources = new FxSourceManager({ sources: ['fake'], drivers: {} }, c).extend('fake', () => fake);
  c.instance(FX, new FxService({ db, sources, clock }));
  return c;
}

function run(container: Container): Promise<unknown> {
  return fxRefreshJob.handle(undefined, standaloneContext({ id: 'j1', kind: 'payments.fx.refresh', attempts: 1, maxAttempts: 1, tenantId: null, container, log: quiet }));
}

describe('payments.fx.refresh job on Postgres', () => {
  it('calls the rate source once when two replicas refresh at the same time', async () => {
    const fake = new FakeFxSource({ rates: { EUR: '0.92' } }, { clock });
    const [a, b] = [await replica(fake), await replica(fake)];
    const hold = fake.hold();
    const first = run(a);
    await hold.entered;
    // Replica a holds the leader lock inside the source call, so replica b returns at once.
    await run(b);
    expect(fake.calls).toHaveLength(1);
    hold.release();
    await first;
    expect(await worker.db.select({ currency: fxRates.currency, value: fxRates.value }).from(fxRates)).toEqual([{ currency: 'EUR', value: '0.92' }]);
  });

  it('lets the other replica refresh once the first one released the lock', async () => {
    const fake = new FakeFxSource({ rates: { EUR: '0.92' } }, { clock });
    const [a, b] = [await replica(fake), await replica(fake)];
    await run(a);
    await run(b);
    expect(fake.calls).toHaveLength(2);
  });
});
