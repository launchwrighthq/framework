// The provider in a booted app, the webhook route through the http module, and the reconcile job.
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { ACCOUNT_FOLD_HOOKS, DB, dbProvider, FoldHookRegistry } from '@launchwrighthq/db';
import { createTables, recordingFoldHook } from '@launchwrighthq/db/testing';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, BootError, CLOCK, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { type JobContext, leader, outboxEvents, queueProvider, registeredSchedules, standaloneContext } from '@launchwrighthq/queue';
import { PERMISSIONS, rbacProvider } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHAIN_READER,
  ENTITLEMENTS,
  EVENTS_RETRY_LOCK,
  FakeChainReader,
  type FakePaymentDriver,
  FX,
  FX_REFRESH_LOCK,
  FX_SOURCES,
  PAYMENT_DRIVERS,
  PAYMENT_FEE,
  PAYMENTS,
  payments,
  paymentsConfig,
  paymentsProvider,
  paymentsRoutes,
  RECONCILE_LOCK,
  reconcileJob,
  transition,
} from '../../src/index.mts';
import { settlementTables } from '../../src/testing/index.mts';
import { RELAY } from '../support/kits.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const quiet = jsonLogger({ write: () => undefined });
const base = [dbProvider, rbacProvider, auditProvider, queueProvider, httpProvider, fixedSizingProvider, paymentsProvider];
const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

async function boot(payments: Record<string, unknown> = {}, extra: ReturnType<typeof provider>[] = []): Promise<App> {
  const app = createApp({ providers: [...base, ...extra], config: { db: { driver: 'pglite' }, payments }, logger: quiet });
  open.push(app);
  await app.boot();
  await createTables(app.get(DB), [...settlementTables, auditLog]);
  return app;
}

async function failure(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('paymentsProvider', () => {
  it('registers its fold hook beside the other hooks when the app has the fold hooks', async () => {
    const notes = recordingFoldHook('notes', 60);
    const accounts = provider({
      name: 'accounts',
      register(app) {
        app.instance(ACCOUNT_FOLD_HOOKS, new FoldHookRegistry().register(notes));
      },
    });
    const app = await boot({}, [accounts]);
    expect(app.get(ACCOUNT_FOLD_HOOKS).list().map((h) => [h.module, h.order])).toEqual([
      ['payments', 10],
      ['notes', 60],
    ]);
  });

  it('boots without the fold hooks when the app has no auth', async () => {
    const app = await boot();
    expect(app.has(ACCOUNT_FOLD_HOOKS)).toBe(false);
  });

  it('binds the services, registers its leaves, and schedules the reconcile job', async () => {
    const app = await boot();
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['payments.read', 'payments.refund']));
    expect(app.bindings().find((b) => b.token === 'payments')).toMatchObject({ boundBy: 'payments', lifetime: 'singleton' });
    expect(app.get(ENTITLEMENTS)).toBeDefined();
    expect(app.get(PAYMENT_DRIVERS).configured()).toEqual(['fake']);
    expect(registeredSchedules().find((s) => s.name === RECONCILE_LOCK)).toMatchObject({ cron: '* * * * *', def: { kind: 'payments.reconcile' } });
  });

  it('keeps the schedules of one app when another app in the process shuts down', async () => {
    const first = await boot({ events: { store: true } });
    await boot({ events: { store: true } });
    open.splice(open.indexOf(first), 1);
    await first.shutdown();
    expect(registeredSchedules().map((s) => s.name)).toEqual(expect.arrayContaining([RECONCILE_LOCK, EVENTS_RETRY_LOCK]));
  });

  it('fails boot with BootError naming the key when a driver misses a required config key', async () => {
    const app = createApp({ providers: base, config: { db: { driver: 'pglite' }, payments: { default: 'stripe', drivers: { stripe: { webhookSecret: 'whsec_x' } } } }, logger: quiet });
    open.push(app);
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ context: { module: 'payments', key: 'payments.drivers.stripe.secretKey' } });
    expect((error as Error).message).toContain('payments.drivers.stripe.secretKey');
  });

  it('fails boot when relay has no on-chain reader, and boots when an app binds CHAIN_READER', async () => {
    const bad = createApp({ providers: base, config: { db: { driver: 'pglite' }, payments: { default: 'relay', drivers: { relay: RELAY } } }, logger: quiet });
    open.push(bad);
    expect(await failure(bad.boot())).toMatchObject({ context: { key: 'payments.drivers.relay.rpcUrls' } });

    const chain = provider({ name: 'chain', requires: ['payments'], register: (app) => app.singleton(CHAIN_READER, () => new FakeChainReader()) });
    const app = await boot({ default: 'relay', drivers: { relay: RELAY } }, [chain]);
    expect(app.get(PAYMENT_DRIVERS).driver('relay').supports('needsPolling')).toBe(true);
  });

  it('refuses an unknown default driver at boot', async () => {
    const app = createApp({ providers: base, config: { db: { driver: 'pglite' }, payments: { default: 'paypal' } }, logger: quiet });
    open.push(app);
    expect(await failure(app.boot())).toMatchObject({ context: { key: 'payments.default' } });
  });
});

describe('POST /payments/webhooks/:driver', () => {
  async function setup() {
    const app = await boot({ drivers: { fake: {} } });
    const hono = buildHonoApp(app, [paymentsRoutes]);
    const fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const { payment } = await app.get(PAYMENTS).checkout({ subject: { tenantId: TENANT, type: 'user', id: 'u1' }, price: { currency: 'USD', minor: 999 }, title: 'Pro', features: [{ feature: 'pro' }] });
    const signed = fake.sign({ id: 'evt_route_1', type: 'payment.updated', providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    const post = (driver: string, raw: Uint8Array, headers: Record<string, string>) => hono.request(`/payments/webhooks/${driver}`, { method: 'POST', body: new Uint8Array(raw), headers });
    return { app, signed, post };
  }

  it('settles with the raw body, answers 200, and answers a replay with duplicate', async () => {
    const { app, signed, post } = await setup();
    const first = await post('fake', signed.raw, signed.headers);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, outcome: 'settled' });
    const replay = await post('fake', signed.raw, signed.headers);
    expect(await replay.json()).toEqual({ ok: true, outcome: 'duplicate' });
    expect((await app.get(DB).select({ name: outboxEvents.name }).from(outboxEvents)).map((e) => e.name).sort()).toEqual(['payments.checkout_started', 'payments.settled']);
    expect(await app.get(ENTITLEMENTS).has({ tenantId: TENANT, type: 'user', id: 'u1' }, 'pro')).toBe(true);
  });

  it('answers 401 for a re-serialised JSON body (not the raw bytes) and for a missing signature', async () => {
    const { signed, post } = await setup();
    const pretty = new Uint8Array(Buffer.from(JSON.stringify(JSON.parse(Buffer.from(signed.raw).toString('utf8')), null, 2)));
    const res = await post('fake', pretty, signed.headers);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'payments.webhook.signature' } });
    expect((await post('fake', signed.raw, { 'content-type': 'application/json' })).status).toBe(401);
  });

  it('answers 409 payments.not_settled for a refund that comes before its settlement', async () => {
    const { app, post } = await setup();
    const fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const [ref] = [...fake.checkouts.keys()];
    const early = fake.sign({ id: 'evt_route_refund', type: 'payment.updated', providerRef: ref as string, status: 'refunded' });
    const res = await post('fake', early.raw, early.headers);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'payments.not_settled' } });
  });

  it('schedules the stored event retry job when payments.events.store is on', async () => {
    await boot({ drivers: { fake: {} }, events: { store: true } });
    expect(registeredSchedules().find((s) => s.name === EVENTS_RETRY_LOCK)).toMatchObject({ cron: '* * * * *', def: { kind: 'payments.events.retry' } });
  });

  it('answers 400 for a signed body that is not JSON, and 404 for a driver that is not configured', async () => {
    const { app, post } = await setup();
    const fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const notJson = fake.sign('not json');
    expect((await post('fake', notJson.raw, notJson.headers)).status).toBe(400);
    expect((await post('stripe', new Uint8Array([123, 125]), {})).status).toBe(404);
    expect((await post('nope', new Uint8Array([123, 125]), {})).status).toBe(404);
  });
});

describe('payments.reconcile job', () => {
  function context(app: App): JobContext {
    return standaloneContext({ id: 'j1', kind: 'payments.reconcile', attempts: 1, maxAttempts: 1, tenantId: null, container: app.createScope(), log: quiet });
  }

  it('runs one pass, and returns at once while another holder has the leader lock', async () => {
    const app = await boot({ drivers: { fake: { polling: true } } });
    const fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const { order, payment } = await app.get(PAYMENTS).checkout({ subject: { tenantId: TENANT, type: 'user', id: 'u1' }, price: { currency: 'USD', minor: 999 }, title: 'Pro' });
    fake.setStatus(payment.providerRef as string, 'succeeded');

    const other = leader(RECONCILE_LOCK, app.get(DB));
    expect(await other.acquire()).toBe(true);
    await reconcileJob.handle(undefined, context(app));
    expect((await app.get(PAYMENTS).getOrder(TENANT, order.id))?.state).toBe('pending');
    await other.release();

    await reconcileJob.handle(undefined, context(app));
    expect((await app.get(PAYMENTS).getOrder(TENANT, order.id))?.state).toBe('paid');
  });

  it('reads the closed payments within reconcile.lateFillMaxAgeMs of the config, 48 hours by default', async () => {
    expect(paymentsConfig.parse({}).reconcile.lateFillMaxAgeMs).toBe(48 * 3_600_000);
    const app = await boot({ drivers: { fake: { checkout: 'deposit', polling: true } }, reconcile: { lateFillMaxAgeMs: 3_600_000 } });
    const fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const { payment } = await app.get(PAYMENTS).checkout({ subject: { tenantId: TENANT, type: 'user', id: 'u1' }, price: { currency: 'USD', minor: 999 }, title: 'Pro' });
    await transition(app.get(DB), 'payment', payment, 'pending', 'expired');
    // Changed 2 hours ago: outside the 1 hour of the config, inside reconcile.maxAgeMs (48 hours).
    await app.get(DB).update(payments).set({ updatedAt: new Date(app.get(CLOCK).date().getTime() - 2 * 3_600_000) }).where(eq(payments.id, payment.id));
    fake.setStatus(payment.providerRef as string, 'succeeded');
    expect(await app.get(PAYMENTS).reconcile()).toMatchObject({ checked: 0, changed: 0 });
  });

  it('is a payments.reconcile job with one attempt', () => {
    expect(reconcileJob).toMatchObject({ kind: 'payments.reconcile', maxAttempts: 1 });
  });
});

describe('PAYMENT_FEE', () => {
  it('gives the fee of a payment that the fake driver settles without one', async () => {
    const fees = provider({ name: 'fees', register: (app) => void app.instance(PAYMENT_FEE, ({ amount }) => ({ currency: amount.currency, minor: 59n })) });
    const app = await boot({}, [fees]);
    const { payment } = await app.get(PAYMENTS).checkout({ subject: { tenantId: TENANT, type: 'user', id: 'u1' }, price: { currency: 'USD', minor: 999 }, title: 'Pro', features: [{ feature: 'pro' }] });
    const fake = app.get(PAYMENT_DRIVERS).driver('fake') as FakePaymentDriver;
    const signed = fake.sign({ id: 'evt_fee', type: 'payment.updated', providerRef: payment.providerRef as string, status: 'succeeded', amount: { currency: 'USD', minor: '999' } });
    expect(await app.get(PAYMENTS).handleWebhook('fake', signed.raw, signed.headers)).toBe('settled');
    const [row] = await app.get(DB).select().from(payments).where(eq(payments.id, payment.id));
    expect(row?.fee).toBe(59n);
  });
});

describe('payments.fx config', () => {
  it('binds FX and schedules no rate refresh when fx.sources is empty', async () => {
    const app = await boot();
    expect(registeredSchedules().find((s) => s.name === FX_REFRESH_LOCK)).toBeUndefined();
    expect((await app.get(FX).rateOn('USD', '2026-12-14')).usdPerUnit).toBe(1);
  });

  it('schedules job payments.fx.refresh on fx.refresh.cron when a source is set', async () => {
    const app = await boot({ fx: { sources: ['fake'] } });
    expect(registeredSchedules().find((s) => s.name === FX_REFRESH_LOCK)).toMatchObject({ cron: paymentsConfig.parse({}).fx.refresh.cron, def: { kind: 'payments.fx.refresh' } });
    expect(app.get(FX_SOURCES).sources().map((s) => s.name)).toEqual(['fake']);
  });

  it('refuses an unknown first source at boot naming payments.fx.sources', async () => {
    const app = createApp({ providers: base, config: { db: { driver: 'pglite' }, payments: { fx: { sources: ['nope'] } } }, logger: quiet });
    open.push(app);
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'kernel.driver.unknown', context: { key: 'payments.fx.sources' } });
  });

  it('refuses an unknown key of a source config at boot', async () => {
    const app = createApp({ providers: base, config: { db: { driver: 'pglite' }, payments: { fx: { sources: ['fake', 'coingecko'], drivers: { coingecko: { key: 'x' } } } } }, logger: quiet });
    open.push(app);
    expect(await failure(app.boot())).toMatchObject({ context: { key: 'payments.fx.drivers.coingecko.key' } });
  });

  it('gives FX the rates of fx.fixed', async () => {
    const app = await boot({ fx: { fixed: { XTR: '0.013' } } });
    expect(await app.get(FX).rateOn('XTR', '2026-12-14')).toMatchObject({ value: '0.013', source: 'fixed' });
  });

  it.each([{ EUR: '1.1' }, { USD: '1' }, { xtr: '0.013' }, { XTR: '0' }, { XTR: 'free' }])('refuses the fixed rate %j', (fixed) => {
    expect(paymentsConfig.safeParse({ fx: { fixed } }).success).toBe(false);
  });

  it('refuses a currency outside the fx list in fx.currencies', () => {
    expect(paymentsConfig.safeParse({ fx: { currencies: ['XAU'] } }).success).toBe(false);
    expect(paymentsConfig.safeParse({ fx: { currencies: ['EUR', 'TON'] } }).success).toBe(true);
  });
});
