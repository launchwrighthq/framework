import { cacheProvider } from '@launchwrighthq/cache';
import { dbProvider } from '@launchwrighthq/db';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { analyticsCommand, analyticsProvider, type FakeGa4Driver, GA4 } from '../../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });
const MESSAGE = { fieldPath: 'events[0].params.page_location', description: 'Value is too long.', validationCode: 'VALUE_INVALID' };

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function run(args: string[], fake: Record<string, unknown> = {}) {
  const app = createApp({
    providers: [dbProvider, cacheProvider, analyticsProvider],
    config: { db: { driver: 'pglite' }, cache: { default: 'memory' }, analytics: { ga4: { measurementId: 'G-ABC123XYZ9', drivers: { fake: { apiSecret: 'fake-secret', ...fake } } } } },
    env: 'local',
    logger: silent,
  });
  await app.boot();
  apps.push(app);
  const out: string[] = [];
  const err: string[] = [];
  const code = await analyticsCommand.run(args, { app, out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err, fake: app.get(GA4).drivers.driver() as FakeGa4Driver };
}

describe('lw analytics ga4 validate', () => {
  it('prints no message and exits 0 when the tag takes page_view', async () => {
    const r = await run(['ga4', 'validate']);
    expect(r).toMatchObject({ code: 0, out: ['default page_view: no validation message'] });
    expect(r.fake.validated.map((v) => v.request.body.events[0]?.name)).toEqual(['page_view']);
    expect(r.fake.sent).toEqual([]);
  });

  it('prints each validation message and exits 1', async () => {
    const r = await run(['ga4', 'validate', '--event', 'login'], { messages: [MESSAGE] });
    expect(r).toMatchObject({ code: 1, out: ['default login: events[0].params.page_location Value is too long. (VALUE_INVALID)'] });
  });

  it('exits 1 with the code for params that the catalogue refuses', async () => {
    const r = await run(['ga4', 'validate', '--event', 'search']);
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/^analytics\.ga4\.invalid: GA4 params\.search_term/);
    expect(r.fake.validated).toEqual([]);
  });

  it('sends the params of --params', async () => {
    const r = await run(['ga4', 'validate', '--event', 'search', '--params', '{"search_term":"jazz"}']);
    expect(r.code).toBe(0);
    expect(r.fake.validated[0]?.request.body.events[0]?.params).toEqual({ search_term: 'jazz' });
  });

  it('prints the usage and exits 2 for an unknown subcommand', async () => {
    const r = await run(['ga4', 'check']);
    expect(r.code).toBe(2);
    expect(r.err[0]).toMatch(/^usage: lw analytics ga4 validate/);
  });
});
