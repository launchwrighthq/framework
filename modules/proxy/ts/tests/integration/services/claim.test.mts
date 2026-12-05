// A project replaces the claim filter of the pool through the container, with no subclass.
import { DB } from '@launchwrighthq/db';
import { testDb } from '@launchwrighthq/db/testing';
import { type App, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { INTERVALS, IntervalRunner } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultClaimFilter, PROXY, PROXY_CLAIM_FILTER, proxyProvider } from '../../../src/index.mts';
import { proxyTables } from '../../../src/schema.mts';
import { insertExit, SEALED, sealedBox, standingClock } from '../../support/pool.mts';

const t = await testDb({ driver: 'pg', tables: proxyTables });
const NOW = '2026-11-20T10:00:00.000Z';
const silent = jsonLogger({ write: () => undefined });
const PROXY_CONFIG = { profiles: { dc: { driver: 'fake' } }, tasks: { crawl: { chain: 'dc' } } };

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function boot(register: (a: App) => void): Promise<App> {
  const db = provider({ name: 'db', register: (a) => a.instance(DB, t.db) });
  const clock = provider({ name: 'test-clock', register: (a) => a.instance(CLOCK, standingClock(NOW)) });
  // The standing clock never waits, so a live `proxy.sync` loop would never yield. No interval runs.
  const intervals = provider({ name: 'test-intervals', register: (a) => a.instance(INTERVALS, new IntervalRunner({ enabled: false })) });
  const project = provider({ name: 'app', requires: ['proxy'], register });
  const app = createApp({
    providers: [clock, db, intervals, secretsProvider, proxyProvider, project],
    config: { secrets: { default: 'fake', drivers: { fake: {} }, sealed: SEALED }, proxy: PROXY_CONFIG },
    env: 'local',
    logger: silent,
  });
  apps.push(app);
  await app.boot();
  const box = sealedBox();
  await insertExit(t.db, box, { profile: 'dc', id: 'a', country: 'US', ip: '198.51.100.1' }, new Date(NOW));
  await insertExit(t.db, box, { profile: 'dc', id: 'b', country: 'US', ip: '203.0.113.1' }, new Date(NOW));
  return app;
}

describe('PROXY_CLAIM_FILTER', () => {
  it('binds the default filter, which claims the first ranked exit', async () => {
    const app = await boot(() => undefined);
    expect(app.get(PROXY_CLAIM_FILTER)).toBe(defaultClaimFilter);
    expect((await app.get(PROXY).assign('h1', 'crawl'))?.exitId).toBe('dc:a');
  });

  it('takes a project filter that keeps the holder off an exit', async () => {
    const app = await boot((a) => a.instance(PROXY_CLAIM_FILTER, (candidate, ctx) => candidate.exitId !== 'dc:a' && defaultClaimFilter(candidate, ctx)));
    expect((await app.get(PROXY).assign('h1', 'crawl'))?.exitId).toBe('dc:b');
  });
});
