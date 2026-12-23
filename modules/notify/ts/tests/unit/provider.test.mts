import { ACCOUNT_FOLD_HOOKS, DB, dbProvider, FoldHookRegistry, USER_DATA, UserDataHookRegistry } from '@launchwrighthq/db';
import { type App, BootError, createApp, provider, z } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { outbox, OUTBOX, QUEUE, queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { PERMISSIONS, rbacProvider } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AccountDevice,
  AUTH_DEVICE_NEW_EVENT,
  AUTH_SESSION_ENDED_EVENT,
  defineNotification,
  NEW_DEVICE_TYPE,
  type NotificationDefinition,
  NOTIFY,
  NOTIFY_ACCOUNTS,
  notifyProvider,
  RECIPIENTS,
} from '../../src/index.mts';
import { createNotifyTables } from '../../src/testing/index.mts';

const base = [dbProvider, queueProvider, rbacProvider, notifyProvider];
const queue = { default: 'fake', outbox: { relay: false }, retention: { enabled: false } };

function typeOn(channel: string, extra: Partial<NotificationDefinition<{ n: number }>> = {}) {
  return defineNotification({
    type: 'test.thing',
    schema: z.object({ n: z.number() }),
    channels: { [channel]: (p: { n: number }) => ({ text: String(p.n) }) },
    defaults: {},
    digestible: false,
    ...extra,
  });
}

function withType(def: ReturnType<typeof typeOn>) {
  return provider({ name: 'things', requires: ['notify'], register: (app) => void app.get(NOTIFY).register(def) });
}

async function bootFailure(providers: Parameters<typeof createApp>[0]['providers'], notify: Record<string, unknown> = {}): Promise<BootError> {
  const app = createApp({ providers, config: { db: { driver: 'pglite' }, queue, notify }, env: 'production' });
  const err = await app.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  await app.shutdown();
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

let open: Array<{ shutdown(): Promise<void> }> = [];
afterEach(async () => {
  for (const a of open) await a.shutdown();
  open = [];
});

describe('notifyProvider', () => {
  it('binds NOTIFY and RECIPIENTS, registers its leaves and the digest schedules', async () => {
    const app = createApp({ providers: [...base, withType(typeOn('log'))], config: { db: { driver: 'pglite' }, queue } });
    open.push(app);
    await app.boot();
    expect(app.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['notify.read', 'notify.send']));
    expect(app.get(NOTIFY).catalog.get('test.thing').type).toBe('test.thing');
    expect(await app.get(RECIPIENTS).resolve(['u1'], { tenantId: null, channels: [] })).toEqual([]);
    expect(registeredSchedules().map((s) => s.name)).toEqual(expect.arrayContaining(['notify.digest_hourly', 'notify.digest_daily']));
  });

  it('schedules the receipt read only when it is on and a channel in use has receipts', async () => {
    const scheduled = async (channel: string, receipts: Record<string, unknown>) => {
      const app = createApp({ providers: [...base, withType(typeOn(channel))], config: { db: { driver: 'pglite' }, queue, notify: { drivers: channel === 'expo' ? { expo: {} } : {}, receipts } } });
      await app.boot();
      const names = registeredSchedules().map((s) => s.name);
      await app.shutdown();
      return names.includes('notify.push_receipts');
    };
    expect(await scheduled('expo', { enabled: true })).toBe(true);
    expect(await scheduled('expo', {})).toBe(false);
    expect(await scheduled('log', { enabled: true })).toBe(false);
  });

  it('fails boot with the key of a channel that a definition names and the config lacks', async () => {
    const err = await bootFailure([...base, withType(typeOn('telegram'))]);
    expect(err.code).toBe('notify.channel.config');
    expect(err.context).toMatchObject({ module: 'notify', key: 'notify.drivers.telegram.botToken', envFile: '.env.production' });
    expect(err.message).toContain('notify.drivers.telegram.botToken');
  });

  it('fails boot with the key of a bad configured channel', async () => {
    const err = await bootFailure(base, { drivers: { sms: { accountSid: 'nope', authToken: 'x', from: '+15005550001' } } });
    expect(err.context).toMatchObject({ key: 'notify.drivers.sms.accountSid' });
  });

  it('fails boot for a channel that no driver provides', async () => {
    const err = await bootFailure([...base, withType(typeOn('pigeon'))]);
    expect(err).toMatchObject({ code: 'notify.channel.unknown', context: { key: 'notify.drivers.pigeon' } });
  });

  it('fails boot for the email channel without the mail module, and boots with it', async () => {
    const err = await bootFailure([...base, withType(typeOn('email'))]);
    expect(err).toMatchObject({ code: 'notify.channel.mail', context: { key: 'notify.drivers.email' } });
    const app = createApp({ providers: [...base, mailProvider, withType(typeOn('email'))], config: { db: { driver: 'pglite' }, queue } });
    open.push(app);
    await app.boot();
  });

  it('fails boot when a type sends email with an unsubscribe link and notify.unsubscribe is not set', async () => {
    const providers = [...base, mailProvider, withType(typeOn('email', { source: 'auto' }))];
    const noSecret = await bootFailure(providers);
    expect(noSecret).toMatchObject({ code: 'notify.unsubscribe.config', context: { key: 'notify.unsubscribe.secret' } });
    expect(noSecret.message).toContain('"test.thing"');
    const noBase = await bootFailure(providers, { unsubscribe: { secret: 'x'.repeat(32) } });
    expect(noBase).toMatchObject({ code: 'notify.unsubscribe.config', context: { key: 'notify.unsubscribe.baseUrl' } });
    const campaign = await bootFailure([...base, mailProvider, withType(typeOn('email', { unsubscribe: true }))]);
    expect(campaign.code).toBe('notify.unsubscribe.config');
    const app = createApp({
      providers,
      config: { db: { driver: 'pglite' }, queue, notify: { unsubscribe: { secret: 'x'.repeat(32), baseUrl: 'https://app.example.com' } } },
    });
    open.push(app);
    await app.boot();
  });

  it('fails boot for a definition permission that no module registers', async () => {
    const err = await bootFailure([...base, withType(typeOn('log', { permission: 'things.read' }))]);
    expect(err).toMatchObject({ code: 'notify.permission.unknown' });
  });

  it('fails boot for a bad config value', () => {
    const create = () => createApp({ providers: base, config: { db: { driver: 'pglite' }, queue, notify: { budget: { limit: 0, windowMs: 1000 } } }, env: 'production' });
    expect(create).toThrow(BootError);
    expect(create).toThrow(expect.objectContaining({ context: expect.objectContaining({ key: 'notify.budget.limit' }) }));
  });

  it('refuses a bad definition and a second definition of one type', async () => {
    expect(() => typeOn('log', { type: 'Bad' })).toThrow(expect.objectContaining({ code: 'notify.definition.invalid' }));
    expect(() => typeOn('log', { type: 'notify.digest' })).toThrow(expect.objectContaining({ code: 'notify.definition.invalid' }));
    expect(() => typeOn('log', { defaults: { email: 'instant' } })).toThrow(expect.objectContaining({ code: 'notify.definition.invalid' }));
    const app = createApp({ providers: [...base, withType(typeOn('log'))], config: { db: { driver: 'pglite' }, queue } });
    open.push(app);
    await app.boot();
    expect(() => app.get(NOTIFY).register(typeOn('log'))).toThrow(expect.objectContaining({ code: 'notify.type.exists' }));
  });
});

const TENANT = '00000000-0000-4000-8000-00000000000a';
const device = (id: string): AccountDevice => ({ id, name: null, surface: 'browser', browser: 'Firefox', os: 'Linux', lastSeenAt: new Date(0) });

/** An app with a stand-in for `auth`: the fold and user data hook registries and the account reads, with the devices of `u1`. */
async function accountsApp(devices: AccountDevice[]): Promise<App> {
  const accounts = provider({
    name: 'accounts',
    register(app) {
      app.instance(ACCOUNT_FOLD_HOOKS, new FoldHookRegistry());
      app.instance(USER_DATA, new UserDataHookRegistry());
      app.instance(NOTIFY_ACCOUNTS, {
        timezoneOf: async () => 'UTC',
        timezonesOf: async (_tenantId, userIds) => new Map(userIds.map((id) => [id, 'UTC'])),
        devices: async () => devices,
        visitorOf: async () => undefined,
      });
    },
  });
  const app = createApp({
    providers: [dbProvider, queueProvider, rbacProvider, accounts, notifyProvider],
    config: { db: { driver: 'pglite' }, queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } } },
  });
  open.push(app);
  await app.boot();
  await createQueueTables(app.get(DB));
  await createNotifyTables(app.get(DB));
  return app;
}

/** Writes one `auth.device_new` event as `auth` does, relays it and runs the jobs. */
async function deviceNew(app: App, deviceId: string): Promise<void> {
  await app.get(DB).transaction((tx) =>
    outbox.write(tx, { name: AUTH_DEVICE_NEW_EVENT, payload: { userId: 'u1', deviceId, place: { device: 'Firefox on Linux', city: 'Berlin', country: 'DE' } }, tenantId: TENANT }),
  );
  await outbox.relay();
  const worker = app.get(QUEUE).worker({ scheduler: false });
  for (let i = 0; i < 10 && (await worker.runOnce()) > 0; i++);
}

/** Writes one `auth.session_ended` event as `auth` does and relays it. */
async function sessionEnded(app: App, reason: string, deviceId: string): Promise<void> {
  await app.get(DB).transaction((tx) => outbox.write(tx, { name: AUTH_SESSION_ENDED_EVENT, payload: { userId: 'u1', sessionId: 's1', reason, deviceId }, tenantId: TENANT }));
  await outbox.relay();
}

describe('notifyProvider with an account module', () => {
  it('drops the push rows of a device when the user signs out there, and keeps them for a replaced session', async () => {
    const app = await accountsApp([]);
    const subs = app.get(NOTIFY).subscriptions;
    await subs.subscribe('u1', 'expo', 'ExponentPushToken[d1]', { tenantId: TENANT, deviceId: 'd0000000-0000-4000-8000-000000000001' });
    await subs.subscribe('u1', 'expo', 'ExponentPushToken[d2]', { tenantId: TENANT, deviceId: 'd0000000-0000-4000-8000-000000000002' });
    await sessionEnded(app, 'replaced', 'd0000000-0000-4000-8000-000000000001');
    expect(await subs.list('u1')).toHaveLength(2);
    await sessionEnded(app, 'signed-out', 'd0000000-0000-4000-8000-000000000001');
    expect((await subs.list('u1')).map((s) => s.address)).toEqual(['ExponentPushToken[d2]']);
  });

  it('keeps the listeners and schedules of one app when another app in the process shuts down', async () => {
    const first = await accountsApp([]);
    const second = await accountsApp([]);
    open = open.filter((a) => a !== first);
    await first.shutdown();
    expect(registeredSchedules().map((s) => s.name)).toContain('notify.retention');
    const subs = second.get(NOTIFY).subscriptions;
    await subs.subscribe('u1', 'expo', 'ExponentPushToken[d1]', { tenantId: TENANT, deviceId: 'd0000000-0000-4000-8000-000000000001' });
    const box = second.get(OUTBOX);
    await second
      .get(DB)
      .transaction((tx) =>
        box.write(tx, { name: AUTH_SESSION_ENDED_EVENT, payload: { userId: 'u1', sessionId: 's1', reason: 'signed-out', deviceId: 'd0000000-0000-4000-8000-000000000001' }, tenantId: TENANT }),
      );
    await box.relay();
    expect(await subs.list('u1')).toEqual([]);
  });

  it('registers the notify fold hook and the retention schedule', async () => {
    const app = await accountsApp([]);
    expect(app.get(ACCOUNT_FOLD_HOOKS).list().map((h) => h.module)).toEqual(['notify']);
    expect(registeredSchedules().map((s) => s.name)).toContain('notify.retention');
  });

  it('registers the notify user data hook', async () => {
    const app = await accountsApp([]);
    expect(app.get(USER_DATA).list().map((h) => [h.module, h.order])).toEqual([['notify', 60]]);
  });

  it('sends auth.new-device on auth.device_new for a second device', async () => {
    const app = await accountsApp([device('d-old'), device('d-new')]);
    await deviceNew(app, 'd-new');
    const [item] = await app.get(NOTIFY).inbox.list('u1');
    expect(item).toMatchObject({ type: NEW_DEVICE_TYPE, title: 'New sign-in', tenantId: TENANT });
    expect(item!.body).toContain('Firefox on Linux in Berlin, DE');
  });

  it('sends nothing for the first device of a user', async () => {
    const app = await accountsApp([device('d-first')]);
    await deviceNew(app, 'd-first');
    expect(await app.get(NOTIFY).inbox.list('u1')).toEqual([]);
  });
});
