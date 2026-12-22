// userbotsProvider: the leaves, the hourly sweep, the boot refusals, and the exits of the real
// proxy pool with its fake driver.
import { randomBytes } from 'node:crypto';
import { DB, dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { type App, createApp, type Provider, provider } from '@launchwrighthq/kernel';
import { proxyProvider } from '@launchwrighthq/proxy';
import { proxyAssignments, proxyTables } from '@launchwrighthq/proxy/schema';
import { QUEUE, queueProvider, queueTables, registeredSchedules } from '@launchwrighthq/queue';
import { PERMISSIONS, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { USERBOT_SIGN_IN, USERBOTS, USERBOTS_TRANSPORT, userbotsProvider, userbotsTables } from '../../src/index.mts';
import { logins } from '../../src/schema.mts';
import { APPS, fakeTelegram, PHONES } from '../support/world.mts';

const SEALED = { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') };
let app: App | undefined;
afterEach(async () => {
  await app?.shutdown();
  app = undefined;
});

interface BootOptions {
  userbots?: Record<string, unknown>;
  secrets?: Record<string, unknown>;
  config?: Record<string, unknown>;
  providers?: Provider[];
}

async function boot({ userbots = {}, secrets = { sealed: SEALED }, config = {}, providers = [] }: BootOptions = {}): Promise<{ app: App; telegram: ReturnType<typeof fakeTelegram> }> {
  const telegram = fakeTelegram();
  const transport = provider({ name: 'fake-telegram', requires: ['userbots'], register: (a) => a.instance(USERBOTS_TRANSPORT, telegram.transport) });
  const db = await snapshotDb({ tables: [...queueTables, roles, rolePermissions, userRoles, ...proxyTables, ...userbotsTables] });
  app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), queueProvider, rbacProvider, secretsProvider, ...providers, userbotsProvider, transport],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      secrets: { default: 'fake', ...secrets },
      userbots: { apps: APPS, gapSeconds: 0, ...userbots },
      ...config,
    },
  });
  await app.boot();
  return { app, telegram };
}

describe('userbotsProvider', () => {
  it('registers the leaves and the hourly sweep, and removes the sweep at shutdown', async () => {
    const { app: booted } = await boot();
    const mine = (): string[][] => registeredSchedules().filter((s) => s.name === 'userbots.sweep').map((s) => [s.cron, s.def.kind]);
    expect(booted.get(PERMISSIONS).all()).toEqual(expect.arrayContaining(['userbots.read', 'userbots.write']));
    expect(mine()).toEqual([['0 * * * *', 'userbots.sweep']]);
    await booted.shutdown();
    app = undefined;
    expect(mine()).toEqual([]);
  });

  it('boots with no Telegram app and no sealed box', async () => {
    const { app: booted } = await boot({ userbots: { apps: {} }, secrets: {} });
    expect(await booted.get(USERBOTS).room()).toEqual({ lookups: 0, calls: 0 });
  });

  it('refuses a Telegram app without a sealed box', async () => {
    await expect(boot({ secrets: {} })).rejects.toMatchObject({ code: 'userbots.boot.sealed' });
  });

  it('refuses a proxy mode without the proxy module', async () => {
    await expect(boot({ userbots: { proxy: 'required' } })).rejects.toMatchObject({ code: 'userbots.boot.proxy' });
  });

  it('runs the sweep as a queue job', async () => {
    const { app: booted } = await boot();
    const db = booted.get(DB);
    await booted.get(USERBOT_SIGN_IN).start({ label: 'A', phone: PHONES.a });
    await db.update(logins).set({ expiresAt: new Date(0) });
    const [sweep] = registeredSchedules().filter((s) => s.name === 'userbots.sweep');
    if (sweep === undefined) throw new Error('no schedule');
    await booted.get(QUEUE).dispatch(sweep.def, undefined);
    await booted.get(QUEUE).worker({ scheduler: false, concurrency: 1 }).runOnce();
    expect(await db.select().from(logins)).toEqual([]);
  });

  it('keeps one exit of the proxy pool per account, from the first sign-in step on', async () => {
    const { app: booted, telegram } = await boot({
      userbots: { proxy: 'required' },
      providers: [proxyProvider],
      config: { proxy: { profiles: { fake: { driver: 'fake' } }, tasks: { telegram: 'fake' } } },
    });
    const signIn = booted.get(USERBOT_SIGN_IN);
    const { loginId } = await signIn.start({ label: 'A', phone: PHONES.a });
    await signIn.code(loginId, '12345');
    await booted.get(USERBOTS).lookup('acme_news');
    expect(telegram.calls.every((c) => c.proxy !== undefined)).toBe(true);
    expect(new Set(telegram.calls.map((c) => c.proxy)).size).toBe(1);
    const held = await booted.get(DB).select().from(proxyAssignments);
    expect(held.map((a) => [a.holder, a.task])).toEqual([[`userbots:${loginId}`, 'telegram']]);
  });
});
