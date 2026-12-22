import { randomUUID } from 'node:crypto';
import { DEVICES, USERS } from '@launchwrighthq/auth';
import { DEVICE_IP_INDEXES_SQL } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { freshAccountSignal, linkedAccountSignal, type LinkRow, type SignalContext } from '../../../src/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

let t: TestApp;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.close();
});

const link = { id: randomUUID(), tenantId: TENANT, token: 'r_0000000000', ownerId: randomUUID(), kind: 'user', partnerLinkId: null, createdAt: new Date(0), foldedAt: null, foldedFrom: null } satisfies LinkRow;

function context(over: Partial<SignalContext>): SignalContext {
  return { tx: t.db, tenantId: TENANT, inviterId: randomUUID(), inviteeId: randomUUID(), visitorId: null, place: {}, link, now: new Date(0), ...over };
}

async function telegramUser(subject: string): Promise<string> {
  const { user } = await t.app.get(USERS).resolve(TENANT, { provider: 'telegram', subject }, { mergeVerifiedEmail: false, signUp: true });
  return user.id;
}

describe('freshAccountSignal', () => {
  it('stays quiet at the default threshold of 0', async () => {
    const inviteeId = await telegramUser('9000000001');
    expect(await freshAccountSignal({ provider: 'telegram', idAbove: 0 }).fires(context({ inviteeId }))).toBe(false);
  });

  it('fires for a Telegram id above the threshold and not for one below', async () => {
    const signal = freshAccountSignal({ provider: 'telegram', idAbove: 8_000_000_000 });
    const fresh = await telegramUser('8000000001');
    const old = await telegramUser('120000');
    expect([await signal.fires(context({ inviteeId: fresh })), await signal.fires(context({ inviteeId: old }))]).toEqual([true, false]);
  });
});

const MAX = 3;
const ON = { linkedAccount: true, linkedIpMaxAccounts: MAX };

/** Gives `n` other accounts a device each on `ip`. */
async function neighbours(n: number, ip: string): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    const userId = await telegramUser(`77${i}`);
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId }, { deviceKey: `neighbour-key-${i}` }, { ip });
  }
}

describe('linkedAccountSignal', () => {
  it('fires when the sign-up IP is the IP of a device of the inviter', async () => {
    const inviterId = await telegramUser('1');
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'inviter-key-1' }, { ip: '192.0.2.10' });
    expect(await linkedAccountSignal(ON).fires(context({ inviterId, place: { ip: '192.0.2.10' } }))).toBe(true);
  });

  it('fires when the visitor of the invitee has a device key of the inviter', async () => {
    const inviterId = await telegramUser('2');
    const visitor = await t.visitor();
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'shared-key-2' }, {});
    await t.app.get(DEVICES).seen({ tenantId: TENANT, visitorId: visitor.id }, { deviceKey: 'shared-key-2' }, {});
    expect(await linkedAccountSignal(ON).fires(context({ inviterId, visitorId: visitor.id }))).toBe(true);
  });

  it('stays quiet for another IP and another device, and when config turns it off', async () => {
    const inviterId = await telegramUser('3');
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'inviter-key-3' }, { ip: '192.0.2.10' });
    expect([
      await linkedAccountSignal(ON).fires(context({ inviterId, place: { ip: '192.0.2.99' } })),
      await linkedAccountSignal({ ...ON, linkedAccount: false }).fires(context({ inviterId, place: { ip: '192.0.2.10' } })),
    ]).toEqual([false, false]);
  });

  it('ignores an IP that more accounts use than the limit, and still fires at the limit', async () => {
    const ip = '192.0.2.10';
    const inviterId = await telegramUser('4');
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'inviter-key-4' }, { ip });
    // The inviter and the invitee are two of the accounts of the IP.
    await neighbours(MAX - 2, ip);
    expect(await linkedAccountSignal(ON).fires(context({ inviterId, place: { ip } }))).toBe(true);
    const one = await telegramUser('5');
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: one }, { deviceKey: 'one-more-key' }, { ip });
    expect(await linkedAccountSignal(ON).fires(context({ inviterId, place: { ip } }))).toBe(false);
  });

  it('reads the accounts of an IP through the indexes of its first and last place', async () => {
    const ip = '192.0.2.10';
    const inviterId = await telegramUser('8');
    await t.app.get(DEVICES).seen({ tenantId: TENANT, userId: inviterId }, { deviceKey: 'inviter-key-8' }, { ip });
    for (const statement of DEVICE_IP_INDEXES_SQL.split('\n')) await t.db.execute(sql.raw(statement));
    const plan = await t.db.transaction(async (tx) => {
      const ran: SQL[] = [];
      const counted = new Proxy(tx as Db, { get: (target, name) => (name === 'execute' ? (query: SQL) => (ran.push(query), target.execute(query)) : Reflect.get(target, name)) });
      await linkedAccountSignal(ON).fires(context({ tx: counted, inviterId, place: { ip } }));
      await tx.execute(sql`set local enable_seqscan = off`);
      return JSON.stringify(await Promise.all(ran.map((query) => tx.execute(sql`explain ${query}`))));
    });
    expect(plan).toContain('auth_devices_first_ip');
    expect(plan).toContain('auth_devices_last_ip');
  });

  it('fires for a shared device key on an IP that many accounts use', async () => {
    const ip = '192.0.2.10';
    const inviterId = await telegramUser('6');
    const inviteeId = await telegramUser('7');
    for (const userId of [inviterId, inviteeId]) await t.app.get(DEVICES).seen({ tenantId: TENANT, userId }, { deviceKey: 'one-shared-phone' }, { ip });
    await neighbours(MAX, ip);
    expect(await linkedAccountSignal(ON).fires(context({ inviterId, inviteeId }))).toBe(true);
  });
});
