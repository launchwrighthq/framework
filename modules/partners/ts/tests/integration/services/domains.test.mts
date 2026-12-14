// Two replicas on one Postgres run the domain sync job: the leader lock lets one walk the domains
// while the other reports not_leader, so each domain moves one step per tick.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import type { App } from '@launchwrighthq/kernel';
import { INTERVALS, IntervalRunner } from '@launchwrighthq/queue';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { FakeDomainsDriver } from '../../../src/drivers/domains/fake.mts';
import { bootDomains, DOMAIN_SYNC_TASK, domainsConfig } from '../../../src/services/domains-setup.mts';
import { domainsOn } from '../../support/domains.mts';
import { ACTOR, insertPartner, tables } from '../../support/integrations.mts';

const worker = await committedDb({ tables });
const pools: Db[] = [];
const runners: IntervalRunner[] = [];

afterEach(async () => {
  for (const r of runners.splice(0)) await r.stop();
});
afterAll(async () => {
  for (const db of pools) await db.close();
});

/** One replica: its own pool, its own domain service and interval runner, and the shared provider. */
async function replica(driver: FakeDomainsDriver): Promise<IntervalRunner> {
  const db = await createDb({ driver: 'pg', url: worker.url });
  pools.push(db);
  const runner = new IntervalRunner({ db });
  runners.push(runner);
  const { domains } = domainsOn(db, { driver });
  const app = { get: (t: unknown) => (t === INTERVALS ? runner : domains) } as unknown as App;
  bootDomains(app, domainsConfig.parse({}));
  return runner;
}

describe('the domain sync job on two replicas', () => {
  it('walks each domain one step per tick while the other replica reports not_leader', async () => {
    const driver = new FakeDomainsDriver();
    const partner = await insertPartner(worker.db);
    const { domains } = domainsOn(worker.db, { driver });
    const added = await domains.add(partner, 'go.partner.test', ACTOR);
    const [a, b] = [await replica(driver), await replica(driver)];
    const advances = () => driver.calls.filter((c) => c.op === 'advance').length;
    const before = advances();

    const gate = driver.hold();
    const first = a.run(DOMAIN_SYNC_TASK);
    await gate.entered;
    expect(await b.run(DOMAIN_SYNC_TASK)).toBe('not_leader');
    gate.release();
    expect(await first).toBe('ran');

    expect(advances() - before).toBe(1);
    expect((await domains.page(partner)).rows).toMatchObject([{ id: added.id, state: 'pending_cert' }]);
    expect(await b.run(DOMAIN_SYNC_TASK)).toBe('ran');
    expect((await domains.page(partner)).rows).toMatchObject([{ id: added.id, state: 'live' }]);
  });
});
