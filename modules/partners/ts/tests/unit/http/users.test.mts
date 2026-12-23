// The twin routes of the Users page: the users of the partner with the product columns, and one
// user with its facts.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { type LinkRow, links, partners } from '../../../src/schema.mts';
import { PARTNER_FACTS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let link: LinkRow;
let jar: Jar;
beforeEach(async () => {
  t = await growthApp();
  const owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
  link = await t.link(partner, 'Spring');
  jar = (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, owner.userId)).url))).jar;
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar });

describe('GET /v1/partner-console/users', () => {
  it('lists each user with the link, the click id, the UTM values, the goals and the product columns', async () => {
    const params = ['click_id', 'utm_source'].map((name) => ({ name, enabled: true, required: false }));
    await t.db.update(links).set({ params }).where(eq(links.id, link.id));
    const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}&c=ad-7&utm_source=news`)).cookie);
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'goal.2' });
    await t.join('stranger');
    const body = await (await kind('/users?range=all')).json();
    expect(body).toMatchObject({ total: 1, columns: [{ name: 'episodes', label: 'Episodes' }] });
    expect(body.rows).toMatchObject([{ userId, linkCode: 1, linkName: 'Spring', clickId: 'ad-7', utm: { utm_source: 'news' }, goals: [2], paidMinor: 0, columns: { episodes: 3 } }]);
  });

  it('filters the users by a goal and by a click id', async () => {
    const met = await t.join('met', (await t.arrive(`/?ref=${link.token}&c=ad-1`)).cookie);
    await t.join('other', (await t.arrive(`/?ref=${link.token}&c=ad-2`)).cookie);
    await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId: met, kind: 'goal.1' });
    expect((await (await kind('/users?range=all&goal=1')).json()).rows.map((r: { userId: string }) => r.userId)).toEqual([met]);
    expect((await (await kind('/users?range=all&q=ad-2')).json()).total).toBe(1);
  });
});

describe('a users answer for a member without payments.read', () => {
  it('leaves the paid sum and the payment facts of a user out', async () => {
    const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
    for (const paymentKind of ['checkout.started', 'user.paid', 'user.refunded']) {
      await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: paymentKind, subject: 'p1', payload: { amountMinor: 999, currency: 'USD' } });
    }
    const before = await (await kind(`/users/${userId}`)).json();
    expect(before.events.map((e: { kind: string }) => e.kind).sort()).toEqual(['checkout.started', 'user.paid', 'user.refunded', 'user.registered']);
    const member = await t.signUp('viewer');
    await t.member(partner, member.userId, ['users.read']);
    jar = (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, member.userId)).url))).jar;
    const text = JSON.stringify([await (await kind('/users?range=all')).json(), await (await kind(`/users/${userId}`)).json()]);
    expect(text).toContain('user.registered');
    for (const hidden of ['paidMinor', 'amountMinor', 'checkout.started', 'user.paid', 'user.refunded']) expect(text).not.toContain(hidden);
  });
});

describe('GET /v1/partner-console/users/:userId', () => {
  it('gives one user with its facts and answers 404 to a user of no partner', async () => {
    const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
    const body = await (await kind(`/users/${userId}`)).json();
    expect(body.events.map((e: { kind: string }) => e.kind)).toEqual(['user.registered']);
    expect((await kind(`/users/${await t.join('stranger')}`)).status).toBe(404);
  });
});
