import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deliveries, digestItems, inbox, mutes, notifyTables, notifyUserDataHook, preferences, quietWindows, subscriptions } from '../../../src/index.mts';

const TENANT = '00000000-0000-4000-8000-00000000000a';
const NOW = new Date('2026-11-13T09:00:00Z');
const ANN = { userId: 'ann', endpoint: 'https://push.example.com/ann', agent: 'Firefox ann', email: 'ann@example.com', name: 'Ann Lovelace', tz: 'Pacific/Auckland' };
const BOB = { userId: 'bob', endpoint: 'https://push.example.com/bob', agent: 'Firefox bob', email: 'bob@example.com', name: 'Bob Babbage', tz: 'Europe/Berlin' };
/** The personal values of a person. The user id stays: it is no personal data. */
const personal = (p: typeof ANN) => [p.endpoint, p.agent, p.email, p.name, p.tz, `key-${p.userId}`, `auth-${p.userId}`, `ExponentPushToken[${p.userId}]`];

let db: Db;
beforeEach(async () => {
  db = await createTestDb(notifyTables);
});
afterEach(async () => {
  await db.close();
});

/** The rows of one person, one half in the tenant and one half without a tenant (a system notification). */
async function seed(p: typeof ANN): Promise<void> {
  await db.insert(subscriptions).values([
    { tenantId: TENANT, userId: p.userId, channel: 'webpush', address: p.endpoint, keys: { p256dh: `key-${p.userId}`, auth: `auth-${p.userId}` }, userAgent: p.agent },
    { tenantId: null, userId: p.userId, channel: 'expo', address: `ExponentPushToken[${p.userId}]`, userAgent: p.agent },
  ]);
  const delivery = { type: 'shop.tip', userId: p.userId, channel: 'email', address: p.email, locale: 'en', payload: { name: p.name }, availableAt: NOW };
  await db.insert(deliveries).values([
    { ...delivery, tenantId: TENANT, source: 'request:1', state: 'sent' },
    { ...delivery, tenantId: null, source: 'request:2', state: 'sent' },
    { ...delivery, tenantId: TENANT, source: 'request:3', state: 'pending' },
  ]);
  await db.insert(digestItems).values({ tenantId: null, source: 'request:4', type: 'shop.tip', userId: p.userId, channel: 'email', address: p.email, mode: 'daily', locale: 'en', timezone: 'UTC', payload: { name: p.name } });
  await db.insert(inbox).values({ tenantId: null, userId: p.userId, type: 'shop.tip', body: `hello ${p.name}` });
  await db.insert(quietWindows).values({ userId: p.userId, timezone: p.tz, start: '22:00', end: '07:00' });
  await db.insert(preferences).values({ tenantId: TENANT, userId: p.userId, type: 'shop.tip', channel: 'email', mode: 'daily' });
  await db.insert(mutes).values({ userId: p.userId, type: 'shop.tip' });
}

/** Every row of every notify table, as one text, to search for a value of a person. */
async function everything(): Promise<string> {
  const out: unknown[] = [];
  for (const t of notifyTables) out.push(await db.select().from(t));
  return JSON.stringify(out);
}

describe('notifyUserDataHook', () => {
  beforeEach(async () => {
    await seed(ANN);
    await seed(BOB);
  });

  it('removes every personal value of the user, rows without a tenant included, and keeps the other user whole', async () => {
    await db.transaction((tx) => notifyUserDataHook.erase({ tx, tenantId: TENANT, userId: ANN.userId, now: NOW }));
    const text = await everything();
    for (const value of personal(ANN)) expect(text).not.toContain(value);
    for (const value of personal(BOB)) expect(text).toContain(value);
  });

  it('keeps the sent deliveries with a wiped address and payload, and drops the pending one', async () => {
    await db.transaction((tx) => notifyUserDataHook.erase({ tx, tenantId: TENANT, userId: ANN.userId, now: NOW }));
    const rows = await db.select().from(deliveries).orderBy(asc(deliveries.source));
    const ann = rows.filter((r) => r.userId === ANN.userId);
    expect(ann.map((r) => [r.source, r.state, r.payload])).toEqual([
      ['request:1', 'sent', null],
      ['request:2', 'sent', null],
    ]);
    expect(ann.every((r) => r.address.startsWith('erased:'))).toBe(true);
    expect(rows.filter((r) => r.userId === BOB.userId)).toHaveLength(3);
  });

  it('keeps the preferences and the mutes, which hold no personal data', async () => {
    await db.transaction((tx) => notifyUserDataHook.erase({ tx, tenantId: TENANT, userId: ANN.userId, now: NOW }));
    expect((await db.select().from(preferences)).map((r) => r.userId).sort()).toEqual([ANN.userId, BOB.userId]);
    expect((await db.select().from(mutes)).map((r) => r.userId).sort()).toEqual([ANN.userId, BOB.userId]);
  });

  it('gives the same rows on a second erasure', async () => {
    await db.transaction((tx) => notifyUserDataHook.erase({ tx, tenantId: TENANT, userId: ANN.userId, now: NOW }));
    const once = await everything();
    await db.transaction((tx) => notifyUserDataHook.erase({ tx, tenantId: TENANT, userId: ANN.userId, now: NOW }));
    const ids = (text: string) => (JSON.parse(text) as Array<Array<{ id?: string }>>).map((rows) => rows.map((r) => r.id ?? '').sort());
    expect(ids(await everything())).toEqual(ids(once));
  });

  it('exports the rows of the user that have no tenant', async () => {
    const out = (await notifyUserDataHook.export?.({ tx: db, tenantId: TENANT, userId: ANN.userId, now: NOW })) as Record<string, Array<{ userId: string; tenantId: string | null }>>;
    expect(Object.fromEntries(Object.entries(out).map(([k, rows]) => [k, rows.length]))).toEqual({ subscriptions: 1, deliveries: 1, digestItems: 1, inbox: 1 });
    expect(Object.values(out).flat().every((r) => r.userId === ANN.userId && r.tenantId === null)).toBe(true);
  });
});
