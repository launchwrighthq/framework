// The twin route of the link page: the counters and the strip over the users who registered through
// the link, the same body for the member and the operator, the earned sum for `settlements.read`
// only, and the bot of a bot link.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow } from '../../../src/index.mts';
import { botLinks, facts, type LinkRow, ledger, links, partnerBots, partners } from '../../../src/schema.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;
let link: LinkRow;
beforeEach(async () => {
  t = await growthApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
  link = await t.link(partner, 'Spring');
});
afterEach(async () => {
  await t.close();
});

const DAY = new Date('2026-03-01T10:00:00Z');
const at = (days: number, hours = 0): Date => new Date(DAY.getTime() + days * 86_400_000 + hours * 3_600_000);

async function session(userId: string): Promise<Jar> {
  const signIn = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(signIn.url))).jar;
}

const fact = (userId: string, kind: string, createdAt: Date, linkId: string | null = link.id) => ({ tenantId: TENANT, partnerId: partner.id, userId, kind, linkId, createdAt });

/** Two users of the link: the first engages on day 0, comes back the next day and returns; the second does nothing more. */
async function seed(): Promise<void> {
  const first = (await t.signUp('reader-1')).userId;
  const second = (await t.signUp('reader-2')).userId;
  await t.db.insert(facts).values([
    fact(first, 'user.registered', at(0)),
    fact(first, 'content.started_first', at(0, 2)),
    fact(first, 'goal.1', at(1)),
    fact(first, 'user.returning', at(2)),
    fact(second, 'user.registered', at(0)),
    fact(second, 'link.clicked', at(0, 1)),
  ]);
  await t.db.insert(ledger).values([
    { tenantId: TENANT, partnerId: partner.id, kind: 'share', amountMinor: 500, currency: partner.currency, userId: first, earnedAt: at(1), availableAt: at(1) },
    { tenantId: TENANT, partnerId: partner.id, kind: 'settlement', amountMinor: -500, currency: partner.currency, earnedAt: at(3), availableAt: at(3) },
  ]);
}

describe('GET /v1/partner-console/links/:id/page', () => {
  it('counts the strip over the users who registered through the link', async () => {
    await seed();
    const res = await t.call(`/v1/partner-console/links/${link.id}/page?range=all`, { host: PARTNER_HOST, jar: await session(owner.userId) });
    const body = await res.json();
    expect(body.link).toMatchObject({ id: link.id, name: 'Spring', kind: 'direct' });
    expect(body.counters).toEqual({ newUsers: 2, returningUsers: 1, earnedMinor: 500 });
    expect(body.strip).toEqual({ landsOn: { label: 'Main page', title: null, position: null, telegram: false }, registered: 2, day0: 1, nextDay: 1, returned: 1 });
  });

  it('names the bot of a bot link, and no bot for a direct link', async () => {
    const [bot] = await t.db.insert(partnerBots).values({ tenantId: TENANT, partnerId: partner.id, name: 'Night bot', suggestedUsername: 'night_bot', createdBy: owner.userId }).returning({ id: partnerBots.id });
    await t.db.update(links).set({ kind: 'bot' }).where(eq(links.id, link.id));
    await t.db.insert(botLinks).values({ tenantId: TENANT, linkId: link.id, botId: bot?.id as string });
    const jar = await session(owner.userId);
    expect((await (await t.call(`/v1/partner-console/links/${link.id}/page?range=all`, { host: PARTNER_HOST, jar })).json()).botId).toBe(bot?.id);
    const direct = await t.link(partner, 'Plain');
    expect((await (await t.call(`/v1/partner-console/links/${direct.id}/page?range=all`, { host: PARTNER_HOST, jar })).json()).botId).toBeNull();
  });

  it('gives the operator the body that the member gets', async () => {
    await seed();
    const member = await (await t.call(`/v1/partner-console/links/${link.id}/page?range=all`, { host: PARTNER_HOST, jar: await session(owner.userId) })).json();
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.read']);
    const operator = await (await t.call(`/v1/console/partners/${partner.slug}/links/${link.id}/page?range=all`, { token: op.token })).json();
    expect(operator).toEqual(member);
  });

  it('hides the earned sum from a member without settlements.read', async () => {
    await seed();
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['links.read']);
    const body = await (await t.call(`/v1/partner-console/links/${link.id}/page?range=all`, { host: PARTNER_HOST, jar: await session(m.userId) })).json();
    expect(body.counters).toEqual({ newUsers: 2, returningUsers: 1 });
    expect(body.link.counts).not.toHaveProperty('revenueMinor');
  });

  it('answers 404 for a link of another partner', async () => {
    const other = await t.partner((await t.signUp('other-owner')).userId, 'other');
    const foreign = await t.link(other, 'Elsewhere');
    const res = await t.call(`/v1/partner-console/links/${foreign.id}/page`, { host: PARTNER_HOST, jar: await session(owner.userId) });
    expect(res.status).toBe(404);
  });
});
