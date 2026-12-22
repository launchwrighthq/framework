// The account fold hook of notify on PGlite.
import { type Db, FoldHookRegistry } from '@launchwrighthq/db';
import { createTestDb, foldContext, foldTwice, recordingFoldHook } from '@launchwrighthq/db/testing';
import { asc, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deliveries, digestItems, inbox, mutes, notifyFoldHook, notifyTables, preferences, quietWindows, subscriptions } from '../../../src/index.mts';

const TENANT = '00000000-0000-4000-8000-00000000000a';
const DEVICE = '00000000-0000-4000-8000-0000000000d1';
const VISITOR = '00000000-0000-4000-8000-0000000000e1';
const T0 = new Date('2026-11-13T09:00:00Z');

let db: Db;
beforeEach(async () => {
  db = await createTestDb(notifyTables);
});
afterEach(async () => {
  await db.close();
});

const delivery = (userId: string, source: string, state: string, channel = 'telegram') => ({
  tenantId: TENANT,
  source,
  type: 'shop.tip',
  userId,
  channel,
  address: channel === 'in-app' ? userId : '100',
  locale: 'en',
  payload: {},
  state,
  availableAt: T0,
});

async function seed(): Promise<void> {
  await db.insert(subscriptions).values([
    { tenantId: TENANT, userId: 'from', channel: 'expo', address: 'ExponentPushToken[a]' },
    { tenantId: TENANT, userId: null, visitorId: VISITOR, channel: 'expo', address: 'ExponentPushToken[v]' },
  ]);
  await db.insert(inbox).values({ tenantId: TENANT, userId: 'from', type: 'shop.tip', body: 'hello' });
  await db.insert(deliveries).values([
    delivery('from', 'request:1', 'pending'),
    delivery('from', 'request:1', 'pending', 'in-app'),
    delivery('from', 'request:2', 'sent'),
    // One request reached both users: the row of `from` is a repeat.
    delivery('from', 'request:3', 'pending'),
    delivery('into', 'request:3', 'pending'),
  ]);
  await db.insert(digestItems).values({ tenantId: TENANT, source: 'request:4', type: 'shop.tip', userId: 'from', channel: 'telegram', address: '100', mode: 'daily', locale: 'en', timezone: 'UTC', payload: {} });
  await db.insert(preferences).values([
    { tenantId: TENANT, userId: 'from', type: 'shop.tip', channel: 'telegram', mode: 'off' },
    { tenantId: TENANT, userId: 'from', type: 'shop.tip', channel: 'email', mode: 'daily' },
    { tenantId: TENANT, userId: 'into', type: 'shop.tip', channel: 'telegram', mode: 'instant' },
  ]);
  await db.insert(quietWindows).values([
    { userId: 'from', timezone: 'UTC', start: '22:00', end: '07:00' },
    { userId: 'into', timezone: 'Europe/Berlin', start: '23:00', end: '06:00' },
  ]);
  await db.insert(mutes).values({ userId: 'from', type: 'shop.tip' });
}

async function read() {
  return {
    subscriptions: (await db.select().from(subscriptions).orderBy(asc(subscriptions.address))).map((s) => `${s.address}:${s.userId}`),
    inbox: (await db.select().from(inbox)).map((i) => i.userId),
    deliveries: (await db.select().from(deliveries).orderBy(asc(deliveries.source), asc(deliveries.channel), asc(deliveries.userId))).map(
      (d) => `${d.source}:${d.channel}:${d.userId}:${d.address}:${d.state}`,
    ),
    digest: (await db.select().from(digestItems)).map((d) => d.userId),
    preferences: (await db.select().from(preferences).orderBy(asc(preferences.channel), asc(preferences.userId))).map((p) => `${p.userId}:${p.channel}:${p.mode}`),
    quiet: (await db.select().from(quietWindows)).map((q) => `${q.userId}:${q.timezone}`),
    mutes: (await db.select().from(mutes)).map((m) => `${m.userId}:${m.type}`),
  };
}

describe('notifyFoldHook', () => {
  it('moves the waiting rows to the kept user, keeps its preferences, and is safe to run twice', async () => {
    await seed();
    const { once, twice } = await foldTwice(notifyFoldHook, { db, tenantId: TENANT, from: 'from', into: 'into', read });
    expect(once).toEqual({
      subscriptions: ['ExponentPushToken[a]:into', 'ExponentPushToken[v]:null'],
      inbox: ['into'],
      deliveries: [
        'request:1:in-app:into:into:pending',
        'request:1:telegram:into:100:pending',
        'request:2:telegram:from:100:sent',
        'request:3:telegram:into:100:pending',
      ],
      digest: ['into'],
      preferences: ['into:email:daily', 'into:telegram:instant'],
      quiet: ['into:Europe/Berlin'],
      mutes: ['into:shop.tip'],
    });
    expect(twice).toEqual(once);
  });

  it('keeps a switch of the kept user over a cell and a switch of the folded user', async () => {
    const cell = (userId: string, type: string, channel: string, mode: string) => ({ tenantId: TENANT, userId, type, channel, mode });
    await db.insert(preferences).values([
      cell('into', '*', 'telegram', 'off'),
      cell('into', 'shop.sale', '*', 'off'),
      cell('from', 'shop.tip', 'telegram', 'instant'),
      cell('from', 'shop.sale', 'email', 'instant'),
      cell('from', '*', 'telegram', 'daily'),
      cell('from', 'shop.tip', 'email', 'daily'),
    ]);
    await db.transaction((tx) => notifyFoldHook.fold(foldContext(tx, { db, tenantId: TENANT, from: 'from', into: 'into' })));
    expect((await db.select().from(preferences)).map((p) => `${p.userId}:${p.type}:${p.channel}:${p.mode}`).sort()).toEqual([
      'into:*:telegram:off',
      'into:shop.sale:*:off',
      'into:shop.tip:email:daily',
    ]);
  });

  it('runs in registry order beside another hook, each fold once', async () => {
    await seed();
    const other = recordingFoldHook<Db>('shop', 70);
    const registry = new FoldHookRegistry<Db>().register(other).register(notifyFoldHook);
    expect(registry.list().map((h) => h.module)).toEqual(['notify', 'shop']);
    await db.transaction(async (tx) => {
      for (const hook of registry.list()) await hook.fold(foldContext(tx, { db, tenantId: TENANT, from: 'from', into: 'into' }));
    });
    expect(other.folds()).toBe(1);
    expect((await read()).inbox).toEqual(['into']);
  });

  it('adopts the push subscriptions of a visitor at sign-in', async () => {
    await seed();
    await db.transaction((tx) => notifyFoldHook.adoptVisitor!({ tx, tenantId: TENANT, visitorId: VISITOR, userId: 'into', now: T0 }));
    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.address, 'ExponentPushToken[v]'));
    expect(row).toMatchObject({ userId: 'into', visitorId: null });
  });

  // Config `subscriptions.owners: 'many'` runs without the unique index on (channel, address).
  it('keeps the kept user row of an address that both users hold', async () => {
    await db.execute(sql`drop index notify_subscriptions_channel_address_index`);
    await db.insert(subscriptions).values([
      { tenantId: TENANT, userId: 'from', channel: 'expo', address: 'ExponentPushToken[s]', userAgent: 'from' },
      { tenantId: TENANT, userId: 'into', channel: 'expo', address: 'ExponentPushToken[s]', userAgent: 'into' },
      { tenantId: TENANT, userId: null, visitorId: VISITOR, channel: 'expo', address: 'ExponentPushToken[s]', userAgent: 'visitor' },
    ]);
    await db.transaction((tx) => notifyFoldHook.fold(foldContext(tx, { db, tenantId: TENANT, from: 'from', into: 'into' })));
    await db.transaction((tx) => notifyFoldHook.adoptVisitor!({ tx, tenantId: TENANT, visitorId: VISITOR, userId: 'into', now: T0 }));
    expect((await db.select().from(subscriptions)).map((s) => `${s.userId}:${s.userAgent}`)).toEqual(['into:into']);
  });

  it('drops the push subscriptions of a forgotten device', async () => {
    await db.insert(subscriptions).values([
      { tenantId: TENANT, userId: 'u1', deviceId: DEVICE, channel: 'expo', address: 'ExponentPushToken[d]' },
      { tenantId: TENANT, userId: 'u1', channel: 'expo', address: 'ExponentPushToken[k]' },
    ]);
    await db.transaction((tx) => notifyFoldHook.forgetDevice!({ tx, tenantId: TENANT, deviceId: DEVICE, userId: 'u1', now: T0 }));
    expect((await db.select().from(subscriptions)).map((s) => s.address)).toEqual(['ExponentPushToken[k]']);
  });
});
