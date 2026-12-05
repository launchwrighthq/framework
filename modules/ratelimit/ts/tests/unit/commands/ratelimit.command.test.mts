// `lw ratelimit status`, the sweeper of the database store, and the console endpoint.
import { bootConsoleTest, type ConsoleTest, SYSTEM } from '@launchwrighthq/console/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { type Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { httpProvider } from '@launchwrighthq/http';
import { type App, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { fakeClock } from '@launchwrighthq/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { type PoliciesView, ratelimitConsole } from '../../../src/console/index.mts';
import { ratelimitCommand } from '../../../src/commands/ratelimit.command.mts';
import { buckets, DatabaseRateStoreDriver, RATELIMIT, ratelimitProvider, ratelimitTables, type Step } from '../../../src/index.mts';

const quiet = jsonLogger({ write: () => undefined });
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function bootLimiter(): Promise<App> {
  const app = createApp({
    providers: [httpProvider, ratelimitProvider],
    config: {
      ratelimit: {
        store: 'memory',
        policies: {
          'auth.sign-in': { limit: 5, window: '15m', by: ['ip', 'email'] },
          'api.default': { limit: 600, window: '1m', burst: 100, algorithm: 'token-bucket', by: ['api-key'] },
        },
      },
    },
    logger: quiet,
  });
  // The 15m window of auth.sign-in runs from 10:00 to 10:15, so it is full 450 s after this time.
  app.instance(CLOCK, fakeClock('2026-11-21T10:07:30Z'));
  await app.boot();
  closers.push(() => app.shutdown());
  return app;
}

async function run(app: App, args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await ratelimitCommand.run(args, { app, out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}

describe('lw ratelimit status', () => {
  it('lists every policy with its store and buckets', async () => {
    const app = await bootLimiter();
    await app.get(RATELIMIT).take('auth.sign-in', { ip: '203.0.113.9', email: 'a@x.io' });
    const { code, out } = await run(app, ['status']);
    expect(code).toBe(0);
    expect(out).toContain('api.default: 600/1m, burst 100, token-bucket, by api-key, store memory, on store error allow');
    expect(out).toContain('auth.sign-in: 5/15m, fixed-window, by ip+email, store memory, on store error deny');
    expect(out).toContain('  203.0.113.9:a@x.io: 4 left, full in 450s');
  });

  it('peeks one subject, and gives 2 for a bad call and 1 for an unknown policy', async () => {
    const app = await bootLimiter();
    const one = await run(app, ['status', 'auth.sign-in', 'ip=203.0.113.9', 'email=a@x.io']);
    expect(one.code).toBe(0);
    expect(one.out).toEqual(['auth.sign-in {"ip":"203.0.113.9","email":"a@x.io"}: 5 of 5 left, full in 450s']);
    expect((await run(app, ['status', 'auth.sign-in', 'oops'])).code).toBe(2);
    expect((await run(app, ['nope'])).code).toBe(2);
    const unknown = await run(app, ['status', 'nope']);
    expect(unknown.code).toBe(1);
    expect(unknown.err[0]).toContain('No rate limit policy "nope"');
  });
});

describe('database store sweeper', () => {
  it('deletes only expired rows, in several batches', async () => {
    const db: Db = await createTestDb(ratelimitTables);
    closers.push(() => db.close());
    const store = new DatabaseRateStoreDriver(db);
    const s: Step = { algorithm: 'fixed-window', limit: 5, windowMs: 1_000, capacity: 5, cost: 1 };
    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 7; i += 1) await store.take(`old:${i}`, s, t0);
    await store.take('live', { ...s, windowMs: 3_600_000 }, t0);
    expect(await store.sweep(t0 + 5_000, { batch: 3 })).toBe(7);
    const rows = (await db.execute(sql`select key from ${buckets}`)) as unknown as { rows: Array<{ key: string }> };
    expect(rows.rows.map((r) => r.key)).toEqual(['live']);
    const stopped = new AbortController();
    stopped.abort();
    expect(await store.sweep(t0 + 10_000_000, { signal: stopped.signal })).toBe(0);
  });
});

describe('ratelimitConsole', () => {
  let t: ConsoleTest;
  afterEach(async () => {
    await t.close();
  });

  it('registers ratelimit.read and lists the policies with their buckets', async () => {
    // The 1m fixed window starts on the clock minute. A fixed time in mid-minute keeps the take and the read in one window.
    const clock = fakeClock('2026-11-21T10:00:30Z');
    const fixedClock = provider({ name: 'fixed-clock', register: (app) => app.instance(CLOCK, clock) });
    t = await bootConsoleTest({
      providers: [fixedClock, ratelimitProvider],
      extensions: [ratelimitConsole],
      config: { ratelimit: { store: 'memory', policies: { 'auth.sign-in': { limit: 5, window: '1m', by: ['ip'] } } } },
    });
    expect(t.app.get(PERMISSIONS).all()).toContain('ratelimit.read');
    await t.app.get(RATELIMIT).take('auth.sign-in', { ip: '203.0.113.9' });
    await t.grant('u-plain', ['console.enter']);
    expect((await t.call('u-plain', '/v1/console/ratelimit/policies')).status).toBe(403);
    await t.grant('u-tenant-reader', ['console.enter', 'ratelimit.read']);
    const refused = await t.call('u-tenant-reader', '/v1/console/ratelimit/policies');
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain('203.0.113.9');
    const rbac = t.app.get(RBAC);
    const role = await rbac.createRole(SYSTEM, { slug: 'platform-ratelimit', label: 'Platform rate limits' });
    await rbac.grant(SYSTEM, role.id, ['console.enter', 'ratelimit.read']);
    await rbac.assign(SYSTEM, 'u-reader', role.id);
    const res = await t.call('u-reader', '/v1/console/ratelimit/policies');
    expect(res.status).toBe(200);
    const body = (await res.json()) as PoliciesView;
    expect(body.policies).toHaveLength(1);
    expect(body.policies[0]).toMatchObject({ name: 'auth.sign-in', algorithm: 'fixed-window', limit: 5, by: ['ip'], store: 'memory', onStoreError: 'deny' });
    expect(body.policies[0]?.buckets).toEqual([{ subject: '203.0.113.9', remaining: 4, resetAt: '2026-11-21T10:01:00.000Z' }]);
  });
});
