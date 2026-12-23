// The twin routes of the Events page: the facts of the partner with their filters.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow, partners } from '../../../src/index.mts';
import { PARTNER_FACTS, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, SYSTEM, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let jar: Jar;
beforeEach(async () => {
  t = await growthApp();
  const owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  jar = (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, owner.userId)).url))).jar;
});
afterEach(async () => {
  await t.close();
});

const kind = (path: string) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar });

describe('GET /v1/partner-console/events', () => {
  it('lists the facts, the newest first, filtered by kind and by click id', async () => {
    const link = await t.link(partner);
    const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}&c=ad-3`)).cookie);
    const all = await (await kind('/events?range=all')).json();
    expect(all.rows.map((r: { kind: string }) => r.kind)).toEqual(['user.registered', 'link.clicked']);
    const clicks = await (await kind('/events?range=all&kinds=link.clicked&clickId=ad-3')).json();
    expect(clicks).toMatchObject({ total: 1, rows: [{ kind: 'link.clicked', clickId: 'ad-3', linkId: link.id }] });
    expect((await (await kind(`/events?range=all&userId=${userId}`)).json()).total).toBe(1);
  });
});

describe('an events answer while the payments switch is off', () => {
  const kindsOf = async (path: string) => {
    const body = await (await kind(path)).json();
    return [body.total, body.rows.map((r: { kind: string }) => r.kind).sort()];
  };

  it('leaves the payment facts out of the rows, the total and the kinds', async () => {
    const userId = await t.join('friend', (await t.arrive(`/?ref=${(await t.link(partner)).token}`)).cookie);
    for (const paymentKind of ['checkout.started', 'user.paid']) await t.app.get(PARTNER_FACTS).record({ tenantId: TENANT, partnerId: partner.id, userId, kind: paymentKind, subject: 'p1', payload: {} });
    const names = async () => (await (await kind('/events/kinds')).json()).rows.map((r: { name: string }) => r.name);
    expect(await kindsOf('/events?range=all')).toEqual([2, ['link.clicked', 'user.registered']]);
    expect(await kindsOf('/events?range=all&kinds=user.paid')).toEqual([0, []]);
    expect((await names()).filter((n: string) => /^(checkout|user\.(paid|refunded))/.test(n))).toEqual([]);
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    expect(await kindsOf('/events?range=all')).toEqual([4, ['checkout.started', 'link.clicked', 'user.paid', 'user.registered']]);
    expect(await kindsOf('/events?range=all&kinds=user.paid')).toEqual([1, ['user.paid']]);
    expect(await names()).toContain('user.paid');
  });
});

describe('GET /v1/partner-console/events/kinds', () => {
  it('lists the registered kinds and one kind per live goal', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Email', condition: { kind: 'email_added' } }, SYSTEM);
    const rows = (await (await kind('/events/kinds')).json()).rows as Array<{ name: string; label: string }>;
    expect(rows.at(-1)).toEqual({ name: 'goal.1', label: 'Email' });
    expect(rows.map((r) => r.name)).toContain('link.clicked');
  });
});
