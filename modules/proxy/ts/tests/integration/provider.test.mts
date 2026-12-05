// Two replicas on one test Postgres both register `proxy.sync`, and one interval tick lists the
// profile once. Each app is one process: its own pool of connections, its own interval runner.
import { createDb, type Db, dbProvider } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { type App, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { INTERVALS, leader, queueProvider } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { PROXY, proxyProvider, WebshareProxyProvider } from '../../src/index.mts';
import { proxyTables } from '../../src/schema.mts';
import { SEALED } from '../support/pool.mts';
import { fixture, recorded } from '../support/recorded.mts';

const P = fixture('routes', 'webshare-plans.json');
const EVERY_MS = 60_000;
const worker = await committedDb({ tables: proxyTables });
const silent = jsonLogger({ write: () => undefined });
const apps: App[] = [];
const dbs: Db[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
  for (const db of dbs.splice(0)) await db.close();
});

/** A gate that holds every list call until `open()`, and tells which replica reached it first. */
function listGate() {
  let open: () => void = () => undefined;
  let reach: (replica: number) => void = () => undefined;
  const opened = new Promise<void>((r) => (open = r));
  const reached = new Promise<number>((r) => (reach = r));
  return { opened, reached, open: () => open(), reach: (replica: number) => reach(replica) };
}

async function replica(index: number, clock: ReturnType<typeof fakeClock>, gate: ReturnType<typeof listGate>, calls: number[]): Promise<App> {
  const r = recorded(P.routes);
  const testClock = provider({ name: 'test-clock', register: (app) => void app.instance(CLOCK, clock) });
  const gatedWebshare = provider({
    name: 'gated-webshare',
    requires: ['proxy'],
    register: () => undefined,
    boot: (app) =>
      void app.get(PROXY).profiles.extend(
        'webshare',
        (cfg, { profile, now }) =>
          new WebshareProxyProvider(cfg, {
            profile,
            now,
            fetch: async (url, init) => {
              calls[index] = (calls[index] ?? 0) + 1;
              gate.reach(index);
              await gate.opened;
              return r.fetch(url, init);
            },
          }),
      ),
  });
  const app = createApp({
    providers: [testClock, dbProvider, secretsProvider, queueProvider, proxyProvider, gatedWebshare],
    config: {
      db: { driver: 'pg', url: worker.url },
      secrets: { default: 'fake', drivers: { fake: {} }, sealed: SEALED },
      queue: { default: 'fake', outbox: { relay: false, transport: false }, retention: { enabled: false }, metrics: { enabled: false } },
      proxy: { profiles: { webshare_dc: P.profiles.webshare_dc }, sync: { everyMs: EVERY_MS } },
    },
    env: 'local',
    logger: silent,
  });
  apps.push(app);
  await app.boot();
  return app;
}

/** Calls `run()` until the task of `app` has no open tick, then gives the outcome of that call. */
async function settledRun(app: App): Promise<string> {
  for (;;) {
    const outcome = await app.get(INTERVALS).run('proxy.sync');
    if (outcome !== 'busy') return outcome;
    // One round trip lets the open tick reach its database answer; no timer is involved.
    await worker.db.execute(sql`select 1`);
  }
}

describe('proxyProvider proxy.sync on two replicas', () => {
  it('lists the profile on one replica per interval tick while the other reports not_leader', async () => {
    const clock = fakeClock();
    const gate = listGate();
    const calls = [0, 0];
    // The test holds the leader lock while both apps boot, so the start tick of each finds it taken.
    const lockDb = await createDb({ driver: 'pg', url: worker.url });
    dbs.push(lockDb);
    const hold = leader('proxy.sync', lockDb);
    expect(await hold.acquire()).toBe(true);
    const apps2 = [await replica(0, clock, gate, calls), await replica(1, clock, gate, calls)];
    expect([await settledRun(apps2[0] as App), await settledRun(apps2[1] as App)]).toEqual(['not_leader', 'not_leader']);
    await hold.release();
    expect(calls).toEqual([0, 0]);

    await clock.advance(EVERY_MS);
    const first = await gate.reached;
    const other = (1 - first) as 0 | 1;
    expect(await settledRun(apps2[other] as App)).toBe('not_leader');
    expect(await (apps2[first] as App).get(INTERVALS).run('proxy.sync')).toBe('busy');
    gate.open();
    for (const app of apps2) await app.get(INTERVALS).stop();
    expect(calls[first]).toBe(1);
    expect(calls[other]).toBe(0);
    const rows = await worker.db.execute(sql`select count(*)::int as n from proxy_exits where profile = 'webshare_dc'`);
    expect((rows.rows[0] as { n: number }).n).toBe(P.routes[0].body.results.length);
  });
});
