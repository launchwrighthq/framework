import { AUDIT, auditLog, auditProvider } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, BootError, createApp, jsonLogger, type Provider } from '@launchwrighthq/kernel';
import { type JobContext, queueProvider, registeredSchedules, standaloneContext } from '@launchwrighthq/queue';
import { afterEach, describe, expect, it } from 'vitest';
import {
  abuseProvider,
  AUDIT_POLICY,
  BOT_DETECTOR,
  botGuard,
  CAPTCHA,
  DISPOSABLE,
  FakeCaptchaVerifier,
  RETENTION,
  retentionJob,
  RISK,
} from '../../src/index.mts';

const silent = jsonLogger({ write: () => undefined });
const TENANT = '0190f0f0-0000-7000-8000-000000000001';

let booted: App | undefined;
/** A second app of one test, which the test may stop itself. */
let second: App | undefined;
afterEach(async () => {
  await booted?.shutdown();
  await second?.shutdown();
  booted = undefined;
  second = undefined;
});

async function bootApp(abuse: Record<string, unknown>, more: Provider[]): Promise<App> {
  const app = createApp({
    providers: [dbProvider, cacheProvider, queueProvider, ...more, abuseProvider],
    config: { db: { driver: 'pglite' }, cache: { default: 'memory' }, abuse },
    env: 'local',
    logger: silent,
  });
  await app.boot();
  return app;
}

async function boot(abuse: Record<string, unknown> = {}, more: Provider[] = []): Promise<App> {
  booted = await bootApp(abuse, more);
  return booted;
}

async function bootError(abuse: Record<string, unknown>): Promise<BootError> {
  const err = await boot(abuse).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

function jobContext(app: App): JobContext {
  return standaloneContext({ id: 'j1', kind: 'abuse.retention', attempts: 1, maxAttempts: 3, tenantId: null, container: app, log: silent });
}

describe('abuseProvider', () => {
  it('binds the services and schedules abuse.retention at 03:17 UTC', async () => {
    const app = await boot();
    expect((await app.get(RISK).score({ ip: '203.0.113.7', email: 'a@mailinator.com', userAgent: 'Mozilla/5.0' })).reasons).toContain('disposable_email');
    expect(app.get(DISPOSABLE).isDisposable('mailinator.com')).toBe(true);
    expect(app.get(CAPTCHA).driver()).toBeInstanceOf(FakeCaptchaVerifier);
    expect(await app.get(CAPTCHA).verify('anything')).toMatchObject({ ok: false });
    expect(registeredSchedules().find((s) => s.name === 'abuse.retention')).toMatchObject({ cron: '17 3 * * *', def: retentionJob });
    expect(app.get(RETENTION).policies()).toEqual([]);
    await app.shutdown();
    booted = undefined;
    expect(registeredSchedules().some((s) => s.name === 'abuse.retention')).toBe(false);
  });

  it('keeps the retention schedule of one app when another app stops', async () => {
    await boot();
    second = await bootApp({}, []);
    await second.shutdown();
    second = undefined;
    expect(registeredSchedules().find((s) => s.name === 'abuse.retention')).toMatchObject({ def: retentionJob });
  });

  it('does not schedule retention when it is off', async () => {
    await boot({ retention: { enabled: false } });
    expect(registeredSchedules().some((s) => s.name === 'abuse.retention')).toBe(false);
  });

  it('fails boot with BootError that names a missing captcha key and the env file', async () => {
    const err = await bootError({ captcha: { default: 'turnstile', drivers: { turnstile: {} } } });
    expect(err.context).toMatchObject({ module: 'abuse.captcha', key: 'abuse.captcha.drivers.turnstile.secret', envFile: '.env.local' });
    expect(err.message).toContain('abuse.captcha.drivers.turnstile.secret');
    expect((await bootError({ captcha: { default: 'recaptcha' } })).context.key).toBe('abuse.captcha.default');
  });

  it('fails boot for an unknown cache driver, a bad cron, a bad regex and a bad threshold', async () => {
    expect((await bootError({ cache: 'nope' })).context).toMatchObject({ module: 'abuse', key: 'abuse.cache', envFile: '.env.local' });
    expect((await bootError({ retention: { cron: 'every day' } })).context).toMatchObject({ key: 'abuse.retention.cron' });
    expect((await bootError({ bot: { allow: ['(x'] } })).message).toMatch(/abuse\.bot\.allow\.0/);
    expect((await bootError({ risk: { thresholds: { review: 90, block: 10 } } })).message).toMatch(/abuse\.risk\.thresholds/);
  });

  it('adds the audit policy when audit is bound, and the job prunes audit_log under the leader lock', async () => {
    const app = await boot({ retention: { audit: { days: 30 } } }, [auditProvider]);
    expect(app.get(RETENTION).policies()).toEqual([{ name: AUDIT_POLICY, days: 30, kind: 'prune' }]);
    const db = app.get(DB);
    await createTables(db, [auditLog]);
    const row = { tenantId: TENANT, actorId: 'u1', action: 'x.y', entity: 'e', entityId: '1' };
    await db.insert(auditLog).values([{ ...row, at: new Date(Date.now() - 40 * 86_400_000) }, row]);
    await retentionJob.handle(undefined, jobContext(app));
    const page = await app.get(AUDIT).query({ tenantId: TENANT, limit: 10 });
    expect(page.rows).toHaveLength(1);
  });

  it('adds no audit policy without the audit provider or when it is off', async () => {
    expect((await boot()).get(RETENTION).has(AUDIT_POLICY)).toBe(false);
    await booted?.shutdown();
    expect((await boot({ retention: { audit: { enabled: false } } }, [auditProvider])).get(RETENTION).has(AUDIT_POLICY)).toBe(false);
  });

  it('botGuard() finds BOT_DETECTOR in the request container', async () => {
    const app = await boot({ bot: { action: 'block' } }, [httpProvider, fixedSizingProvider]);
    expect(app.get(BOT_DETECTOR).options.action).toBe('block');
    const table = routes((r) => r.group({ middleware: [botGuard()] }, (g) => g.post('/signup', () => ({ ok: true }))));
    const hono = buildHonoApp(app, [table]);
    expect((await hono.request('/signup', { method: 'POST', headers: { 'user-agent': 'python-requests/2.32', accept: '*/*' } })).status).toBe(403);
  });
});
