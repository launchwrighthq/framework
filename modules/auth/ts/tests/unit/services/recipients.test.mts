// `auth` gives notify's RECIPIENTS the email and the Telegram chat id of a user.
import { randomBytes } from 'node:crypto';
import { auditProvider } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, provider, type Provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { NOTIFY_ACCOUNTS, notifyProvider, RECIPIENTS, type RecipientResolver } from '@launchwrighthq/notify';
import { eq } from 'drizzle-orm';
import { queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { authProvider, authRecipients, authTables, devices, identities, users } from '../../../src/index.mts';
import { SECRET } from '../../support/app.mts';

const TENANT = '0190f0f0-0000-7000-8000-0000000000aa';
const OTHER = '0190f0f0-0000-7000-8000-0000000000bb';

let app: App;
afterEach(async () => {
  await app.shutdown();
});

async function boot(extra: Provider[] = []): Promise<App> {
  const a = createApp({
    providers: [dbProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider, ...extra],
    config: {
      db: { driver: 'pglite' },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      queue: { default: 'fake', outbox: { relay: false }, retention: { enabled: false } },
      auth: { secret: SECRET, methods: { default: 'fake', drivers: { fake: {} } } },
    },
  });
  await a.boot();
  await createTables(a.get(DB), authTables);
  return a;
}

async function seed(a: App): Promise<{ ada: string; tg: string; other: string }> {
  const db = a.get(DB);
  const [ada] = await db.insert(users).values({ tenantId: TENANT, email: 'ada@example.com', locale: 'de' }).returning();
  const [tg] = await db.insert(users).values({ tenantId: TENANT, email: null }).returning();
  const [other] = await db.insert(users).values({ tenantId: OTHER, email: 'other@example.com' }).returning();
  if (!ada || !tg || !other) throw new Error('seed failed');
  await db.insert(identities).values([
    { tenantId: TENANT, userId: tg.id, provider: 'telegram', subject: '424242' },
    { tenantId: TENANT, userId: ada.id, provider: 'email', subject: 'ada@example.com' },
  ]);
  return { ada: ada.id, tg: tg.id, other: other.id };
}

describe('authRecipients', () => {
  it('gives the email, the Telegram chat id and the locale; leaves out unknown ids and other tenants', async () => {
    app = await boot();
    const { ada, tg, other } = await seed(app);
    const resolver = authRecipients(app.get(DB));
    const got = await resolver.resolve([ada, tg, other, 'ops'], { tenantId: TENANT, channels: ['email', 'telegram'] });
    expect(got).toHaveLength(2);
    expect(got).toEqual(
      expect.arrayContaining([
        { userId: ada, locale: 'de', addresses: { email: ['ada@example.com'] } },
        { userId: tg, locale: 'en', addresses: { telegram: ['424242'] } },
      ]),
    );
    expect(await resolver.resolve([tg], { tenantId: TENANT, channels: ['email'] })).toEqual([{ userId: tg, locale: 'en' }]);
    expect(await resolver.resolve([other], { tenantId: null, channels: ['email'] })).toEqual([{ userId: other, locale: 'en', addresses: { email: ['other@example.com'] } }]);
    expect(await resolver.resolve(['ops'], { tenantId: TENANT, channels: ['email'] })).toEqual([]);
  });
});

describe('authProvider with notify', () => {
  it('joins the auth resolver to the RECIPIENTS binding that is there', async () => {
    const project: RecipientResolver = {
      resolve: async (ids) => ids.filter((id) => id === 'ops').map((userId) => ({ userId, addresses: { slack: ['default'] } })),
    };
    const ops = provider({ name: 'ops', requires: ['notify'], register: (a) => a.instance(RECIPIENTS, project) });
    app = await boot([queueProvider, notifyProvider, ops]);
    const { ada } = await seed(app);
    const got = await app.get(RECIPIENTS).resolve([ada, 'ops'], { tenantId: TENANT, channels: ['email', 'slack'] });
    expect(got).toEqual([
      { userId: ada, locale: 'de', addresses: { email: ['ada@example.com'] } },
      { userId: 'ops', addresses: { slack: ['default'] } },
    ]);
  });

  it('binds NOTIFY_ACCOUNTS with the time zone and the devices of a user', async () => {
    app = await boot([queueProvider, notifyProvider]);
    const { ada } = await seed(app);
    await app.get(DB).update(users).set({ timezone: 'Europe/Berlin' }).where(eq(users.id, ada));
    const accounts = app.get(NOTIFY_ACCOUNTS);
    expect(await accounts.timezoneOf(TENANT, ada)).toBe('Europe/Berlin');
    expect(await accounts.devices(TENANT, ada)).toEqual([]);
  });

  it('reads the time zones of many users with the rule of timezoneOf', async () => {
    app = await boot([queueProvider, notifyProvider]);
    const { ada, tg, other } = await seed(app);
    const db = app.get(DB);
    await db.update(users).set({ timezone: 'Europe/Berlin' }).where(eq(users.id, ada));
    const seen = (iso: string): { firstSeenAt: Date; lastSeenAt: Date } => ({ firstSeenAt: new Date(iso), lastSeenAt: new Date(iso) });
    await db.insert(devices).values([
      { tenantId: TENANT, userId: tg, deviceKey: 'tg-new', timezone: 'Asia/Tokyo', tzSource: 'edge', ...seen('2026-11-13T10:00:00Z') },
      { tenantId: TENANT, userId: tg, deviceKey: 'tg-old', timezone: 'America/New_York', tzSource: 'client', ...seen('2026-11-12T10:00:00Z') },
    ]);
    const accounts = app.get(NOTIFY_ACCOUNTS);
    const zones = await accounts.timezonesOf(TENANT, [ada, tg, other]);
    expect(zones.get(ada)).toBe('Europe/Berlin');
    expect(zones.get(tg)).toBe('America/New_York');
    for (const id of [ada, tg, other]) expect(zones.get(id)).toBe(await accounts.timezoneOf(TENANT, id));
  });
});
