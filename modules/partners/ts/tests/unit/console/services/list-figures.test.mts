// The program figures of the operator Partners list: the live links, the users who came through
// them, the active integrations, the offer of the links, and the payments of all time, gross and
// net of the refunded ones, in the currency of the partner.
import { claims } from '@launchwrighthq/referrals/schema';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../../src/index.mts';
import { facts, integrations, links } from '../../../../src/schema.mts';
import { type GrowthApp, growthApp, TENANT } from '../../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let op: { userId: string; token: string };
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
  op = await t.signUp('operator');
  await t.grant(op.userId, ['partners.read']);
});
afterEach(async () => {
  await t.close();
});

async function claim(linkId: string, token: string, state: string): Promise<string> {
  const invitee = (await t.signUp(`invitee-${state}`)).userId;
  await t.db.insert(claims).values({ tenantId: TENANT, inviterId: partner.ownerId, inviteeId: invitee, linkToken: token, partnerLinkId: linkId, state });
  return invitee;
}

const paid = (userId: string, linkId: string, subject: string, amountMinor: number, currency: string) => ({
  tenantId: TENANT,
  partnerId: partner.id,
  userId,
  linkId,
  kind: 'user.paid',
  subject,
  payload: { paymentId: subject, amountMinor, currency },
});

async function seed(): Promise<void> {
  const link = await t.link(partner, 'Spring');
  await t.db.update(links).set({ offer: { kind: 'free_month', fields: { days: 30 }, limit: null } }).where(eq(links.id, link.id));
  const gone = await t.link(partner, 'Old');
  await t.db.update(links).set({ archivedAt: new Date() }).where(eq(links.id, gone.id));
  const reader = await claim(link.id, link.token, 'confirmed');
  await claim(link.id, link.token, 'rejected');
  await t.db.insert(integrations).values([
    { tenantId: TENANT, partnerId: partner.id, type: 'postbacks', name: 'Night tracker', createdBy: partner.ownerId },
    { tenantId: TENANT, partnerId: partner.id, type: 'test', name: 'Paused sink', active: false, createdBy: partner.ownerId },
  ]);
  await t.db.insert(facts).values([
    paid(reader, link.id, 'pay-1', 1500, partner.currency),
    paid(reader, link.id, 'pay-2', 900, partner.currency),
    paid(reader, link.id, 'pay-3', 700, partner.currency === 'EUR' ? 'USD' : 'EUR'),
    { tenantId: TENANT, partnerId: partner.id, userId: reader, linkId: link.id, kind: 'user.refunded', subject: 'pay-2', payload: { paymentId: 'pay-2', amountMinor: 900, currency: partner.currency } },
  ]);
}

describe('GET /v1/console/partners', () => {
  it('gives each row its live links, its users, its integrations, its offer and its money of all time', async () => {
    await seed();
    const list = await (await t.call('/v1/console/partners', { token: op.token })).json();
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ slug: partner.slug, links: 1, users: 1, integrations: ['Night tracker'], offers: ['Free month'], grossMinor: 2400, netMinor: 1500 });
  });

  it('gives the same figures for one partner', async () => {
    await seed();
    const one = await (await t.call(`/v1/console/partners/${partner.slug}`, { token: op.token })).json();
    expect(one).toMatchObject({ links: 1, users: 1, grossMinor: 2400, netMinor: 1500 });
  });

  it('reads 0 and no names for a partner with no program yet', async () => {
    const list = await (await t.call('/v1/console/partners', { token: op.token })).json();
    expect(list.rows[0]).toMatchObject({ links: 0, users: 0, integrations: [], offers: [], grossMinor: 0, netMinor: 0 });
  });
});
