import { randomUUID } from 'node:crypto';
import { DEVICES, USERS } from '@launchwrighthq/auth';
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

const ON = { linkedAccount: true };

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
      await linkedAccountSignal({ linkedAccount: false }).fires(context({ inviterId, place: { ip: '192.0.2.10' } })),
    ]).toEqual([false, false]);
  });
});
