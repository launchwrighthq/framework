// RateLimiter: keys, takes per algorithm, peek, reset, and the onStoreError rule with its log line.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryCacheDriver } from '@launchwrighthq/cache';
import { formatIp, parseIp } from '@launchwrighthq/http';
import { createContainer, jsonLogger, LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import {
  CacheRateStoreDriver,
  DatabaseRateStoreDriver,
  defaultOnStoreError,
  FakeRateStoreDriver,
  hashPart,
  RateLimiter,
  ratelimitConfig,
  ratelimitTables,
  RateStoreManager,
  subjectPart,
} from '../../../src/index.mts';

function limiter(policies: Record<string, unknown>, opts: { store?: string; logIntervalMs?: number } = {}) {
  const lines: Array<Record<string, unknown>> = [];
  const log = jsonLogger({ write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) });
  const cfg = ratelimitConfig.parse({ store: opts.store ?? 'fake', policies, ...(opts.logIntervalMs ? { logIntervalMs: opts.logIntervalMs } : {}) });
  const stores = new RateStoreManager({ default: opts.store ?? 'fake', drivers: cfg.drivers }, createContainer());
  const clock = fakeClock(new Date(1_800_000_000_000).toISOString());
  const rl = new RateLimiter(cfg, stores, { log, clock });
  return { rl, lines, clock, stores, fake: stores.driver('fake') as FakeRateStoreDriver };
}

describe('RateLimiter', () => {
  it('reads a policy object, a rate string, and the defaults', () => {
    const { rl } = limiter({
      'auth.sign-in': { limit: 5, window: '1m', by: ['ip', 'email'] },
      'api.default': { limit: 600, window: '1m', burst: 100, algorithm: 'token-bucket', by: ['api-key'] },
      'per-ip': '60/min',
    });
    expect(rl.policy('auth.sign-in')).toMatchObject({ algorithm: 'fixed-window', limit: 5, windowMs: 60_000, capacity: 5, onStoreError: 'deny', store: 'fake' });
    expect(rl.policy('api.default')).toMatchObject({ algorithm: 'token-bucket', limit: 600, capacity: 100, onStoreError: 'allow' });
    expect(rl.policy('per-ip')).toMatchObject({ algorithm: 'fixed-window', limit: 60, windowMs: 60_000, by: ['ip'] });
    expect(() => rl.policy('nope')).toThrow(expect.objectContaining({ code: 'ratelimit.policy.unknown' }));
  });

  it('refuses burst without a token bucket, and a bad window', () => {
    expect(ratelimitConfig.safeParse({ policies: { a: { limit: 1, window: '1m', burst: 2 } } }).success).toBe(false);
    expect(ratelimitConfig.safeParse({ policies: { a: { limit: 1, window: 'soon' } } }).success).toBe(false);
    expect(ratelimitConfig.safeParse({ policies: { a: { limit: 1, window: '500ms' } } }).success).toBe(true);
  });

  it('gives { ok, remaining, resetAt, retryAfterMs } and refuses after the limit', async () => {
    const { rl, clock } = limiter({ login: { limit: 2, window: '1m', by: ['ip'] } });
    await clock.advance(15_000);
    expect(await rl.take('login', { ip: '1.2.3.4' })).toEqual({ ok: true, policy: 'login', limit: 2, remaining: 1, resetAt: 1_800_000_060_000, retryAfterMs: 0, bucket: { key: 'rl:login:fw:1.2.3.4', start: 1_800_000_000_000, cost: 1 } });
    expect((await rl.take('login', { ip: '1.2.3.4' })).remaining).toBe(0);
    expect(await rl.take('login', { ip: '1.2.3.4' })).toMatchObject({ ok: false, remaining: 0, retryAfterMs: 45_000 });
    expect((await rl.take('login', { ip: '5.6.7.8' })).ok).toBe(true);
    await expect(rl.take('login', { ip: '1.2.3.4' }, { cost: 0 })).rejects.toMatchObject({ code: 'ratelimit.cost' });
  });

  it('runs the sliding window and the token bucket', async () => {
    const { rl, clock } = limiter({
      sliding: { limit: 2, window: '1s', algorithm: 'sliding-window' },
      bucket: { limit: 10, window: '1s', burst: 2, algorithm: 'token-bucket' },
    });
    expect([(await rl.take('sliding', { ip: 'a' })).ok, (await rl.take('sliding', { ip: 'a' })).ok, (await rl.take('sliding', { ip: 'a' })).ok]).toEqual([true, true, false]);
    await clock.advance(1_500);
    expect((await rl.take('sliding', { ip: 'a' })).ok).toBe(true);
    expect([(await rl.take('bucket', { ip: 'a' })).ok, (await rl.take('bucket', { ip: 'a' })).ok]).toEqual([true, true]);
    expect(await rl.take('bucket', { ip: 'a' })).toMatchObject({ ok: false, retryAfterMs: 100 });
    await clock.advance(100);
    expect((await rl.take('bucket', { ip: 'a' })).ok).toBe(true);
  });

  it('peeks without a take and resets a bucket', async () => {
    const { rl } = limiter({ p: { limit: 1, window: '1m' } });
    expect(await rl.peek('p', { ip: 'a' })).toMatchObject({ ok: true, remaining: 1 });
    await rl.take('p', { ip: 'a' });
    expect(await rl.peek('p', { ip: 'a' })).toMatchObject({ ok: false, remaining: 0 });
    await rl.reset('p', { ip: 'a' });
    expect((await rl.take('p', { ip: 'a' })).ok).toBe(true);
  });

  it('keys by fields, a missing field, or a function', () => {
    expect(subjectPart({ by: ['ip', 'email'] }, { ip: '1.2.3.4', email: 'a:b@x.io' })).toBe('1.2.3.4:a%3Ab%40x.io');
    expect(subjectPart({ by: ['user'] }, {})).toBeUndefined();
    expect(subjectPart({ by: (s) => `${s.tenant ?? '-'}/${s.user ?? '-'}` }, { tenant: 't1' })).toBe('t1%2F-');
    const { rl } = limiter({ p: { limit: 1, window: '1m', by: ['ip', 'email'] } });
    expect(rl.keyOf(rl.policy('p'), { ip: '1.2.3.4', email: 'e' })).toBe('rl:p:fw:1.2.3.4:e');
  });

  it('denies sign-in policies and allows the rest on a store outage, with one log line per interval', async () => {
    expect(defaultOnStoreError('auth.sign-in')).toBe('deny');
    expect(defaultOnStoreError('api.default')).toBe('allow');
    const { rl, lines, clock, fake } = limiter({
      'auth.sign-in': { limit: 5, window: '1m' },
      'api.default': { limit: 5, window: '1m' },
      'telegram.send': { limit: 5, window: '1m', onStoreError: 'deny' },
    });
    fake.down = true;
    expect(await rl.take('auth.sign-in', { ip: 'a' })).toMatchObject({ ok: false, remaining: 0, retryAfterMs: 60_000 });
    expect(await rl.take('api.default', { ip: 'a' })).toMatchObject({ ok: true, remaining: 5 });
    expect((await rl.take('telegram.send', { ip: 'a' })).ok).toBe(false);
    const warnings = () => lines.filter((l) => l.msg === 'ratelimit.store.unavailable');
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toMatchObject({ level: 'warn', store: 'fake', policy: 'auth.sign-in', answer: 'deny', skipped: 0 });
    await clock.advance(60_000);
    await rl.take('api.default', { ip: 'a' });
    expect(warnings()).toHaveLength(2);
    expect(warnings()[1]).toMatchObject({ policy: 'api.default', answer: 'allow', skipped: 2 });
    expect(JSON.stringify(lines)).not.toContain('"ip"');
  });

  it('adds a built-in policy once with ensure, in the default store, with its onStoreError', async () => {
    const { rl, fake } = limiter({});
    rl.ensure('auth:otp.email:2/1m', '2/1m', { by: ['email', 'tenant'], onStoreError: 'deny' });
    rl.ensure('auth:otp.email:2/1m', '9/1m', { by: ['email'] });
    expect(rl.policy('auth:otp.email:2/1m')).toMatchObject({ algorithm: 'fixed-window', limit: 2, windowMs: 60_000, by: ['email', 'tenant'], store: 'fake', onStoreError: 'deny' });
    const subject = { email: 'h1', tenant: 't1' };
    expect([(await rl.take('auth:otp.email:2/1m', subject)).ok, (await rl.take('auth:otp.email:2/1m', subject)).ok, (await rl.take('auth:otp.email:2/1m', subject)).ok]).toEqual([true, true, false]);
    fake.down = true;
    expect((await rl.take('auth:otp.email:2/1m', { email: 'h2', tenant: 't1' })).ok).toBe(false);
  });

  it('logs no subject value when a store fails with a driver message that holds the key', async () => {
    const { rl, lines } = limiter({ 'auth.sign-in': { limit: 5, window: '1m', by: ['email'], store: 'database' } });
    // A database driver puts the statement and its parameters into its message, the key included.
    const leaky = {
      execute: () => {
        throw Object.assign(new Error('relation "ratelimit_buckets" does not exist; params: rl:auth.sign-in:fw:victim%40example.com, victim@example.com'), {
          name: 'DatabaseError',
          code: '42P01',
        });
      },
    } as unknown as Db;
    (rl as unknown as { stores: { extend: (n: string, f: () => unknown) => void } }).stores.extend('database', () => new DatabaseRateStoreDriver(leaky));
    const take = await rl.take('auth.sign-in', { email: 'victim@example.com' });
    expect(take.ok).toBe(false);
    const line = lines.find((l) => l.msg === 'ratelimit.store.unavailable');
    expect(line).toMatchObject({ code: 'ratelimit.store.database', errorClass: 'DatabaseError', errorCode: '42P01' });
    expect(JSON.stringify(lines)).not.toMatch(/victim/);
    await expect(new DatabaseRateStoreDriver(leaky).take('rl:x:fw:victim%40example.com', { algorithm: 'fixed-window', limit: 1, windowMs: 1000, capacity: 1, cost: 1 }, 0)).rejects.toSatisfy(
      (e: Error) => !e.message.includes('victim') && e.message === 'Database rate store take failed (DatabaseError 42P01).',
    );
  });
});

describe('RateLimiter in the transaction of a caller', () => {
  let db: Db | undefined;
  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  async function onDatabase(policy: Record<string, unknown> = { limit: 2, window: '1m', by: ['user'] }) {
    db = await createTestDb(ratelimitTables);
    const made = limiter({ p: { ...policy, store: 'database' } });
    const store = new DatabaseRateStoreDriver(db);
    (made.rl as unknown as { stores: { extend: (n: string, f: () => unknown) => void } }).stores.extend('database', () => store);
    return { ...made, db };
  }

  it('rolls a take and a refund back with the transaction, and keeps a committed take', async () => {
    const { rl, db: handle } = await onDatabase();
    const rollback = new LaunchwrightError('test.rollback', 'The caller rolls its transaction back.');
    const seen: unknown[] = [];
    const error = await handle
      .transaction(async (tx) => {
        seen.push((await rl.take('p', { user: 'u1' }, { tx })).ok);
        const second = await rl.take('p', { user: 'u1' }, { tx });
        seen.push((await rl.peek('p', { user: 'u1' }, { tx })).remaining, await rl.refund(second, { tx }));
        throw rollback;
      })
      .catch((e: unknown) => e);
    expect({ error, seen }).toEqual({ error: rollback, seen: [true, 0, true] });
    expect((await rl.peek('p', { user: 'u1' })).remaining).toBe(2);
    await handle.transaction(async (tx) => rl.take('p', { user: 'u1' }, { tx }));
    expect((await rl.peek('p', { user: 'u1' })).remaining).toBe(1);
  });

  it('throws a store failure in the transaction instead of the onStoreError answer', async () => {
    const { rl } = await onDatabase({ limit: 2, window: '1m', by: ['user'], onStoreError: 'allow' });
    const broken = {
      execute: () => {
        throw Object.assign(new Error('current transaction is aborted'), { name: 'DatabaseError', code: '25P02' });
      },
    } as unknown as Db;
    await expect(rl.take('p', { user: 'u1' }, { tx: broken })).rejects.toMatchObject({ code: 'ratelimit.store.database' });
    expect((await rl.take('p', { user: 'u1' })).ok).toBe(true);
  });

  it('refuses a transaction on a store without the transaction capability', async () => {
    const { rl } = limiter({ p: { limit: 2, window: '1m' } });
    await expect(rl.take('p', { ip: 'a' }, { tx: {} as Db })).rejects.toMatchObject({ code: 'ratelimit.store.capability' });
    await expect(rl.peek('p', { ip: 'a' }, { tx: {} as Db })).rejects.toMatchObject({ code: 'ratelimit.store.capability' });
  });
});

describe('RateLimiter.inline', () => {
  it('adds a policy inline:<route> that two limiters on one store count together', async () => {
    const { rl, stores, clock } = limiter({});
    const peer = new RateLimiter(ratelimitConfig.parse({ store: 'fake' }), stores, { log: jsonLogger({ write: () => undefined }), clock });
    rl.inline('2/min', 'api.bad-bearer');
    peer.inline('2/min', 'api.bad-bearer');
    expect(rl.has('inline:api.bad-bearer')).toBe(true);
    await rl.take('inline:api.bad-bearer', { ip: '203.0.113.7' });
    await peer.take('inline:api.bad-bearer', { ip: '203.0.113.7' });
    expect(await rl.peek('inline:api.bad-bearer', { ip: '203.0.113.7' })).toMatchObject({ ok: false, remaining: 0 });
  });

  it('refuses on a store outage when the inline policy asks for onStoreError deny', async () => {
    const { rl, fake } = limiter({});
    rl.inline('2/min', 'api.bad-bearer', { onStoreError: 'deny' });
    rl.inline('2/min', 'GET /items');
    fake.down = true;
    expect(await rl.peek('inline:api.bad-bearer', { ip: '203.0.113.7' })).toMatchObject({ ok: false, remaining: 0 });
    expect(await rl.peek('inline:GET /items', { ip: '203.0.113.7' })).toMatchObject({ ok: true });
  });
});

describe('RateLimiter: missing subject fields', () => {
  it('throws ratelimit.subject.missing and never counts subjects without the field in one bucket', async () => {
    const { rl, fake } = limiter({ 'auth.sign-in': { limit: 1, window: '1m', by: ['ip', 'email'] } });
    await expect(rl.take('auth.sign-in', { ip: '1.2.3.4' })).rejects.toMatchObject({ code: 'ratelimit.subject.missing', context: { missing: ['email'] } });
    await expect(rl.take('auth.sign-in', { ip: '1.2.3.4', email: ' ' })).rejects.toMatchObject({ code: 'ratelimit.subject.missing' });
    expect(fake.calls).toEqual([]);
  });

  it('skips the policy without a count when it says onMissing skip, and logs the field name', async () => {
    const { rl, fake, lines } = limiter({ p: { limit: 1, window: '1m', onMissing: 'skip' } });
    for (let i = 0; i < 3; i += 1) expect(await rl.take('p', {})).toMatchObject({ ok: true, skipped: true });
    expect(fake.calls).toEqual([]);
    expect(lines.filter((l) => l.msg === 'ratelimit.subject.skipped')).toEqual([expect.objectContaining({ policy: 'p', missing: ['ip'] })]);
  });
});

describe('RateLimiter: keys', () => {
  it('hashes the subject part with SHA-256 when the policy sets hash', () => {
    const { rl } = limiter({ p: { limit: 1, window: '1m', by: ['email'], hash: true } });
    expect(rl.keyOf(rl.policy('p'), { email: 'a@x.io' })).toBe(`rl:p:fw:${hashPart('a%40x.io')}`);
    expect(hashPart('a%40x.io')).toBe(createHash('sha256').update('a%40x.io').digest('hex'));
  });

  it('keys an IPv6 address by its /64 with ip/64 and an IPv4 address as itself', async () => {
    const { rl } = limiter({ p: { limit: 1, window: '1m', by: ['ip/64'] } });
    const p = rl.policy('p');
    expect(rl.keyOf(p, { ip: '2001:db8:1:2:aaaa::1' })).toBe(`rl:p:fw:${encodeURIComponent('2001:db8:1:2::/64')}`);
    expect(rl.keyOf(p, { ip: '::ffff:203.0.113.9' })).toBe('rl:p:fw:203.0.113.9');
    expect((await rl.take('p', { ip: '2001:db8:1:2::5' })).ok).toBe(true);
    expect((await rl.take('p', { ip: '2001:db8:1:2:ffff::9' })).ok).toBe(false);
    expect((await rl.take('p', { ip: '2001:db8:1:3::5' })).ok).toBe(true);
  });
});

describe('RateLimiter: refund, reserve and release', () => {
  it('gives a passed take back into the same window only', async () => {
    const { rl, clock } = limiter({ fails: { limit: 2, window: '1m' } });
    const first = await rl.take('fails', { ip: 'a' });
    await rl.take('fails', { ip: 'a' });
    expect(await rl.refund(first)).toBe(true);
    expect((await rl.take('fails', { ip: 'a' })).ok).toBe(true);
    expect((await rl.take('fails', { ip: 'a' })).ok).toBe(false);
    const old = await rl.peek('fails', { ip: 'a' });
    await clock.advance(60_000);
    const fresh = await rl.take('fails', { ip: 'a' });
    expect(await rl.refund(first)).toBe(false);
    expect((await rl.peek('fails', { ip: 'a' })).remaining).toBe(old.limit - 1);
    expect(await rl.refund(fresh)).toBe(true);
  });

  it('gives tokens back to a token bucket up to its burst', async () => {
    const { rl } = limiter({ tb: { limit: 1, window: '1m', burst: 2, algorithm: 'token-bucket' } });
    const take = await rl.take('tb', { ip: 'a' });
    expect(await rl.refund(take)).toBe(true);
    expect(await rl.refund(take)).toBe(true);
    expect((await rl.peek('tb', { ip: 'a' })).remaining).toBe(2);
  });

  it('throws ratelimit.refund.failed without the subject when the store fails', async () => {
    const { rl, fake } = limiter({ p: { limit: 2, window: '1m', by: ['email'] } });
    const take = await rl.take('p', { email: 'victim@example.com' });
    fake.down = true;
    const err = await rl.refund(take).then(
      () => undefined,
      (e: unknown) => e as Error & { code?: string },
    );
    expect(err).toMatchObject({ code: 'ratelimit.refund.failed' });
    expect(err?.message).not.toMatch(/victim/);
  });

  it('gives nothing back for a refused take', async () => {
    const { rl } = limiter({ one: { limit: 1, window: '1m' } });
    await rl.take('one', { ip: 'a' });
    expect(await rl.refund(await rl.take('one', { ip: 'a' }))).toBe(false);
  });

  it('reserves across policies, gives every take back when one refuses, and releases after a success', async () => {
    const { rl } = limiter({
      'fail.pair': { limit: 2, window: '15m', by: ['ip', 'email'] },
      'fail.ip': { limit: 3, window: '15m', by: ['ip'] },
    });
    const items = (email: string) => [
      { policy: 'fail.pair', subject: { ip: 'a', email } },
      { policy: 'fail.ip', subject: { ip: 'a' } },
    ];
    const one = await rl.reserve(items('x@y.io'));
    expect(one).toMatchObject({ ok: true, fills: false });
    const two = await rl.reserve(items('x@y.io'));
    expect(two).toMatchObject({ ok: true, fills: true });
    const refused = await rl.reserve(items('x@y.io'));
    expect(refused.ok).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    // The refused attempt gave its fail.ip take back, so fail.ip holds 2 of 3.
    expect((await rl.peek('fail.ip', { ip: 'a' })).remaining).toBe(1);
    expect(await rl.release(two)).toBe(2);
    expect((await rl.peek('fail.pair', { ip: 'a', email: 'x@y.io' })).remaining).toBe(1);
  });
});

describe('RateLimiter: anchored fixed window', () => {
  it('starts the window at the first take, so a clock boundary does not reset it', async () => {
    const { rl, clock } = limiter({ p: { limit: 2, window: '1m', anchor: 'first-hit' } });
    await clock.advance(50_000);
    expect((await rl.take('p', { ip: 'a' })).ok).toBe(true);
    expect((await rl.take('p', { ip: 'a' })).ok).toBe(true);
    await clock.advance(20_000);
    expect(await rl.take('p', { ip: 'a' })).toMatchObject({ ok: false, retryAfterMs: 40_000 });
    await clock.advance(40_000);
    expect((await rl.take('p', { ip: 'a' })).ok).toBe(true);
    expect(rl.keyOf(rl.policy('p'), { ip: 'a' })).toBe('rl:p:fa:a');
  });

  it('refuses anchor first-hit on a store that cannot run it, and on another algorithm', () => {
    const { rl } = limiter({ p: { limit: 2, window: '1m', anchor: 'first-hit', store: 'counters' } });
    (rl as unknown as { stores: { extend: (n: string, f: () => unknown) => void } }).stores.extend('counters', () => new CacheRateStoreDriver(new MemoryCacheDriver()));
    expect(ratelimitConfig.safeParse({ policies: { p: { limit: 1, window: '1m', algorithm: 'token-bucket', anchor: 'first-hit' } } }).success).toBe(false);
    expect(() => rl.check('.env')).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'ratelimit.policies.p.anchor' }) }));
  });
});

describe('RateLimiter: limits from dynamic config', () => {
  it('reads the limit and the window on each take, clamped so config may only tighten', async () => {
    const { rl } = limiter({ 'sign-in': { limit: 5, window: '15m', dynamic: { limit: 'signin.max_failures', window: 'signin.lock_minutes' } } });
    const values: Record<string, unknown> = { 'signin.max_failures': 2, 'signin.lock_minutes': '30m' };
    rl.useSettings((key) => values[key]);
    expect(rl.effective(rl.policy('sign-in'))).toMatchObject({ limit: 2, windowMs: 1_800_000 });
    values['signin.max_failures'] = 50;
    values['signin.lock_minutes'] = '1m';
    expect(rl.effective(rl.policy('sign-in'))).toMatchObject({ limit: 5, windowMs: 900_000 });
    values['signin.max_failures'] = 0;
    expect(rl.effective(rl.policy('sign-in'))).toMatchObject({ limit: 1 });
    values['signin.max_failures'] = 'many';
    expect(rl.effective(rl.policy('sign-in'))).toMatchObject({ limit: 5 });
  });

  it('applies the dynamic limit to the takes', async () => {
    const { rl } = limiter({ p: { limit: 5, window: '1m', dynamic: { limit: 'p.limit' } } });
    rl.useSettings(() => 1);
    expect((await rl.take('p', { ip: 'a' })).ok).toBe(true);
    expect(await rl.take('p', { ip: 'a' })).toMatchObject({ ok: false, limit: 1 });
  });

  it('reads the limit key of each subject and keeps one bucket for every key', async () => {
    const tierKey = (s: Readonly<Record<string, string | undefined>>) => (s.tier === '0' ? 'account.tier0_limit' : 'account.limit');
    const { rl } = limiter({ account: { limit: 3, window: '1m', by: ['user'], dynamic: { limit: tierKey } } });
    const values: Record<string, unknown> = { 'account.tier0_limit': 1, 'account.limit': 3 };
    rl.useSettings((key) => values[key]);
    expect(await rl.take('account', { user: 'u1', tier: '0' })).toMatchObject({ ok: true, limit: 1, bucket: { key: 'rl:account:fw:u1', limitKey: 'account.tier0_limit' } });
    expect(await rl.take('account', { user: 'u1', tier: '0' })).toMatchObject({ ok: false, limit: 1 });
    expect(await rl.take('account', { user: 'u1', tier: '1' })).toMatchObject({ ok: true, limit: 3, remaining: 1 });
    expect(await rl.peek('account', { user: 'u1', tier: '1' })).toMatchObject({ limit: 3, remaining: 1 });
    expect(rl.effective(rl.policy('account'))).toMatchObject({ limit: 3 });
  });

  it('gives a token back with the limit of the subject of the take', async () => {
    // The subject limit (5) is above the configured one (2): a refund at the configured size would cut the bucket to 2.
    const { rl } = limiter({ tb: { limit: 2, window: '1m', algorithm: 'token-bucket', dynamic: { limit: () => 'tb.wide', maxLimit: 10 } } });
    rl.useSettings(() => 5);
    const take = await rl.take('tb', { ip: 'a' });
    expect(take).toMatchObject({ remaining: 4, bucket: { limitKey: 'tb.wide' } });
    expect(await rl.refund(take)).toBe(true);
    expect((await rl.peek('tb', { ip: 'a' })).remaining).toBe(5);
  });

  it('fails the boot check when a policy has dynamic keys and no reader', () => {
    const { rl } = limiter({ p: { limit: 5, window: '1m', dynamic: { limit: 'p.limit' } } });
    expect(() => rl.checkDynamic('.env')).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'ratelimit.policies.p.dynamic' }) }));
  });
});

interface SampleSignin {
  floors: Record<string, { max: number; windowMinutes: number; by: string[] }>;
  subject: { email: string; ip: string };
  failureLimit: {
    keptFailuresBeforeLock: number;
    lockRetryAfterSeconds: { above: number; atMost: number };
    parallelAttempts: number;
    parallelPassed: number;
    refundCycles: number;
    windowPassedAfterMinutes: number;
    refusedAttempts: number;
  };
  hashed: { endpoint: string; address: string; bucket: string };
  rateIp: Array<{ ip: string; rate: string }>;
}

const sampleApp = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'sample-app', 'signin.json'), 'utf8')) as SampleSignin;

/** The sample floors as policies: a fixed window from the first hit, keyed by the hashed subject. */
function sampleLimiter() {
  const policies = Object.fromEntries(
    Object.entries(sampleApp.floors).map(([name, f]) => [name, { limit: f.max, window: `${f.windowMinutes}m`, by: f.by, hash: true, anchor: 'first-hit' }]),
  );
  return limiter(policies);
}

/** The canonical spelling of a fixture rate key, so `2001:db8:0:0::/64` reads `2001:db8::/64`. */
function canonicalRate(rate: string): string {
  const [address = '', bits] = rate.split('/');
  const ip = parseIp(address);
  if (ip === null) throw new Error(`the fixture rate key ${rate} holds no address`);
  return bits === undefined ? formatIp(ip) : `${formatIp(ip)}/${bits}`;
}

describe('RateLimiter: the sample sign-in limits', () => {
  const f = sampleApp.failureLimit;
  const pair = { policy: 'signin.fail', subject: sampleApp.subject };
  const day = { policy: 'signin.fail.day', subject: { email: sampleApp.subject.email } };
  const held = async (rl: RateLimiter, item: { policy: string; subject: Record<string, string> }) => {
    const p = await rl.peek(item.policy, item.subject);
    return p.limit - p.remaining;
  };

  it('refuses the attempt after the kept failures, and the last kept failure fills the bucket', async () => {
    const { rl } = sampleLimiter();
    for (let i = 1; i < f.keptFailuresBeforeLock; i += 1) expect(await rl.reserve([pair])).toMatchObject({ ok: true, fills: false });
    expect(await rl.reserve([pair])).toMatchObject({ ok: true, fills: true });
    const locked = await rl.reserve([pair]);
    expect(locked.ok).toBe(false);
    expect(locked.retryAfterMs / 1000).toBeGreaterThan(f.lockRetryAfterSeconds.above);
    expect(locked.retryAfterMs / 1000).toBeLessThanOrEqual(f.lockRetryAfterSeconds.atMost);
  });

  it('lets only the limit of parallel attempts through one count', async () => {
    const { rl } = sampleLimiter();
    const all = await Promise.all(Array.from({ length: f.parallelAttempts }, () => rl.reserve([pair])));
    expect(all.filter((r) => r.ok)).toHaveLength(f.parallelPassed);
    expect(await held(rl, pair)).toBe(f.parallelPassed);
  });

  it('releases a reservation, so a right password costs nothing', async () => {
    const { rl } = sampleLimiter();
    for (let i = 0; i < f.refundCycles; i += 1) {
      const reservation = await rl.reserve([pair]);
      expect(reservation.ok).toBe(true);
      await rl.release(reservation);
    }
    expect(await held(rl, pair)).toBe(0);
  });

  it('leaves the new window alone when it releases a reservation of a passed window', async () => {
    const { rl, clock } = sampleLimiter();
    const old = await rl.reserve([pair]);
    await clock.advance(f.windowPassedAfterMinutes * 60_000);
    for (let i = 0; i < f.keptFailuresBeforeLock; i += 1) expect((await rl.reserve([pair])).ok).toBe(true);
    expect(await rl.release(old)).toBe(0);
    expect((await rl.reserve([pair])).ok).toBe(false);
  });

  it('gives back only the take that a refund names', async () => {
    const { rl } = sampleLimiter();
    const reservation = await rl.reserve([pair, day]);
    expect(await rl.refund(reservation.takes[1]!)).toBe(true);
    expect([await held(rl, pair), await held(rl, day)]).toEqual([1, 0]);
  });

  it('charges none of the other limits for a refused attempt', async () => {
    const { rl } = sampleLimiter();
    for (let i = 0; i < f.keptFailuresBeforeLock; i += 1) await rl.reserve([pair]);
    for (let i = 0; i < f.refusedAttempts; i += 1) expect((await rl.reserve([pair, day])).ok).toBe(false);
    expect(await held(rl, day)).toBe(0);
  });

  it('opens again after a reset of the bucket or after the window passed', async () => {
    const { rl, clock } = sampleLimiter();
    for (let i = 0; i < f.keptFailuresBeforeLock; i += 1) await rl.reserve([pair]);
    await rl.reset(pair.policy, pair.subject);
    expect((await rl.reserve([pair])).ok).toBe(true);
    for (let i = 1; i < f.keptFailuresBeforeLock; i += 1) await rl.reserve([pair]);
    expect((await rl.reserve([pair])).ok).toBe(false);
    await clock.advance(f.windowPassedAfterMinutes * 60_000);
    expect((await rl.reserve([pair])).ok).toBe(true);
  });

  it('keys an address by the SHA-256 that the fixture bucket holds, and keeps no address in the key', () => {
    const { rl } = sampleLimiter();
    const bucket = rl.keyOf(rl.policy(sampleApp.hashed.endpoint), { ip: sampleApp.hashed.address });
    expect(bucket.split(':').at(-1)).toBe(sampleApp.hashed.bucket.split(':').at(-1));
    const pairBucket = rl.keyOf(rl.policy(pair.policy), pair.subject);
    expect(pairBucket).not.toContain(sampleApp.subject.ip);
    expect(pairBucket).not.toContain(encodeURIComponent(sampleApp.subject.email));
  });

  it('keys each address by the /64 that the fixture rate key names', () => {
    const { rl } = limiter({ p: { limit: 1, window: '1m', by: ['ip/64'] } });
    const p = rl.policy('p');
    for (const c of sampleApp.rateIp) expect(decodeURIComponent(rl.keyOf(p, { ip: c.ip }).slice('rl:p:fw:'.length))).toBe(canonicalRate(c.rate));
    const buckets = new Set(sampleApp.rateIp.map((c) => rl.keyOf(p, { ip: c.ip })));
    expect(buckets.size).toBe(new Set(sampleApp.rateIp.map((c) => canonicalRate(c.rate))).size);
  });
});

describe('RateLimiter: a limit per call', () => {
  it('takes and peeks with the limit of the call, on one bucket', async () => {
    const { rl } = limiter({ api: { limit: 1, window: '1m', by: ['user'] } });
    const u = { user: 'u1' };
    expect(await rl.take('api', u, { limit: 3 })).toMatchObject({ ok: true, limit: 3, remaining: 2 });
    expect(await rl.take('api', u, { limit: 3 })).toMatchObject({ ok: true, remaining: 1 });
    expect(await rl.peek('api', u, { limit: 3 })).toMatchObject({ ok: true, limit: 3, remaining: 1 });
    expect(await rl.peek('api', u)).toMatchObject({ ok: false, limit: 1, remaining: 0 });
    expect((await rl.reserve([{ policy: 'api', subject: u, limit: 2 }])).ok).toBe(false);
    await expect(rl.take('api', u, { limit: -1 })).rejects.toMatchObject({ code: 'ratelimit.limit' });
    await expect(rl.peek('api', u, { limit: 1.5 })).rejects.toMatchObject({ code: 'ratelimit.limit' });
  });

  it('wins over the limit of dynamic config, but a policy that config closed stays closed', async () => {
    const { rl } = limiter({ api: { limit: 5, window: '1m', dynamic: { limit: 'api.max', minLimit: 0 } } });
    let max = 2;
    rl.useSettings(() => max);
    expect(await rl.take('api', { ip: 'a' }, { limit: 9 })).toMatchObject({ ok: true, limit: 9, remaining: 8 });
    max = 0;
    expect(await rl.take('api', { ip: 'a' }, { limit: 9 })).toMatchObject({ ok: false, limit: 0 });
  });

  it('gives tokens back up to the limit of the call', async () => {
    const { rl } = limiter({ api: { limit: 2, window: '1m', algorithm: 'token-bucket' } });
    const take = await rl.take('api', { ip: 'a' }, { limit: 10, cost: 4 });
    expect(take).toMatchObject({ ok: true, remaining: 6 });
    expect(await rl.refund(take)).toBe(true);
    expect((await rl.peek('api', { ip: 'a' }, { limit: 10 })).remaining).toBe(10);
  });
});

describe('RateLimiter: refund of a peek', () => {
  it('gives back a take of an earlier request, also from a full bucket', async () => {
    const { rl } = limiter({ api: { limit: 5, window: '1m' } });
    await rl.take('api', { ip: 'a' }, { cost: 5 });
    const later = await rl.peek('api', { ip: 'a' }, { cost: 3 });
    expect(later).toMatchObject({ ok: false, remaining: 0, bucket: { key: 'rl:api:fw:a', start: 1_800_000_000_000, cost: 3 } });
    expect(await rl.refund(later)).toBe(true);
    expect((await rl.peek('api', { ip: 'a' })).remaining).toBe(3);
  });

  it('gives back nothing when the subject has no bucket', async () => {
    const { rl } = limiter({ api: { limit: 5, window: '1m' } });
    expect(await rl.refund(await rl.peek('api', { ip: 'nobody' }))).toBe(false);
  });
});

describe('RateLimiter: a limit of 0', () => {
  it('closes a policy from dynamic config before the store, for each algorithm', async () => {
    const dynamic = { limit: 'max', minLimit: 0 };
    const { rl, fake } = limiter({
      fw: { limit: 5, window: '1m', dynamic, onStoreError: 'allow' },
      sw: { limit: 5, window: '1m', algorithm: 'sliding-window', dynamic },
      tb: { limit: 5, window: '1m', algorithm: 'token-bucket', burst: 9, dynamic },
    });
    rl.useSettings(() => 0);
    fake.down = true;
    for (const name of ['fw', 'sw', 'tb']) {
      const closed = { ok: false, policy: name, limit: 0, remaining: 0, resetAt: 1_800_000_060_000, retryAfterMs: 60_000 };
      expect(await rl.take(name, { ip: 'a' })).toEqual(closed);
      expect(await rl.peek(name, { ip: 'a' })).toEqual(closed);
    }
  });

  it('refuses a subject that onMissing skip would pass', async () => {
    const { rl } = limiter({ api: { limit: 5, window: '1m', onMissing: 'skip', dynamic: { limit: 'max', minLimit: 0 } } });
    rl.useSettings(() => 0);
    expect((await rl.take('api', {})).ok).toBe(false);
  });

  it('keeps the smallest dynamic limit at 1 when the policy names none', async () => {
    const { rl } = limiter({ api: { limit: 5, window: '1m', dynamic: { limit: 'max' } } });
    rl.useSettings(() => 0);
    expect(await rl.take('api', { ip: 'a' })).toMatchObject({ ok: true, limit: 1 });
  });

  it('gives a take back after config closed the policy', async () => {
    const { rl } = limiter({ api: { limit: 5, window: '1m', algorithm: 'token-bucket', dynamic: { limit: 'max', minLimit: 0 } } });
    let max = 5;
    rl.useSettings(() => max);
    const take = await rl.take('api', { ip: 'a' }, { cost: 4 });
    max = 0;
    expect(await rl.refund(take)).toBe(true);
    max = 5;
    expect((await rl.peek('api', { ip: 'a' })).remaining).toBe(5);
  });
});
