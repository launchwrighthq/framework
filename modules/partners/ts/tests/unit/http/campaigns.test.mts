// The twin routes of the Campaigns page: one handler for the member on the partner host and for the
// operator on the operator console. Days are relative to the real today, as the claims are.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, PARTNER_TERMS, type PartnerRow, partners } from '../../../src/index.mts';
import { addDays, utcDay } from '../../../src/services/campaign-spend.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { ACTOR, type CampaignsApp, campaignsApp, insertClaim } from '../../support/campaigns.mts';
import { PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: CampaignsApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;
let link: string;
const today = utcDay(new Date());
beforeEach(async () => {
  t = await campaignsApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
  link = (await t.link(partner, 'Spring')).id;
});
afterEach(async () => {
  await t.close();
});

async function session(userId: string): Promise<Jar> {
  const signIn = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(signIn.url))).jar;
}

const kind = (path: string, jar: Jar, json?: unknown, method?: string) =>
  t.request(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

async function operator(leaves: string[]): Promise<string> {
  const op = await t.signUp(`operator-${leaves.join('-')}`);
  await t.grant(op.userId, leaves);
  return op.token;
}

const body = (over: Record<string, unknown> = {}) => ({ name: 'Winter push', linkIds: [link], startsOn: addDays(today, -2), endsOn: null, amountMinor: 3000, tags: ['q4'], ...over });

describe('POST /v1/partner-console/campaigns', () => {
  it('makes a campaign with its tags and its spend in USD', async () => {
    const res = await kind('/campaigns', await session(owner.userId), body());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: 'Winter push', status: 'running', spendMinor: 3000, tags: [{ name: 'q4' }], figures: { spendMinor: 3000, leads: 0 } });
  });

  it('answers 409 to a link in an overlapping campaign', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    const res = await kind('/campaigns', jar, body({ name: 'Second', startsOn: today }));
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.campaign.overlap']);
  });

  it('answers 422 to a currency with no rate and never converts it 1:1', async () => {
    const res = await kind('/campaigns', await session(owner.userId), body({ currency: 'EUR' }));
    expect([res.status, (await res.json()).error.code]).toEqual([422, 'partners.campaign.no_rate']);
  });

  it('answers 403 to a member without campaigns.write', async () => {
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['campaigns.read']);
    expect((await kind('/campaigns', await session(m.userId), body())).status).toBe(403);
  });
});

describe('GET /v1/partner-console/campaigns', () => {
  it('gives the member and the operator one list, and the operator alone the our figures', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    await insertClaim(t.db, partner, { linkId: link, day: addDays(today, -1) });
    const member = await (await kind('/campaigns?range=all', jar)).json();
    const op = await (await t.request('/v1/console/partners/acme/campaigns?range=all', { token: await operator(['campaigns.read']) })).json();
    expect(member.rows[0].figures).toMatchObject({ leads: 1, spendMinor: 3000, cplMinor: 3000 });
    expect(member.rows[0].figures.our).toBeUndefined();
    expect(op.rows[0].figures).toEqual({ ...member.rows[0].figures, our: { netMinor: 0, netPerLeadMinor: 0, roasBp: 0 } });
  });

  it('leaves the payers and the earnings out for a member with campaigns.read alone', async () => {
    const made = await (await kind('/campaigns', await session(owner.userId), body())).json();
    await insertClaim(t.db, partner, { linkId: link, day: addDays(today, -1) });
    const m = await t.signUp('viewer');
    await t.member(partner, m.userId, ['campaigns.read']);
    const jar = await session(m.userId);
    const list = await (await kind('/campaigns?range=all', jar)).json();
    const open = { spendMinor: 3000, leads: 1, cplMinor: 3000 };
    expect([list.rows[0].figures, list.rows[0].range, list.totals.range]).toEqual([open, open, open]);
    const page = await (await kind(`/campaigns/${made.id}`, jar)).json();
    expect(Object.keys(page).sort()).toEqual(['byLink', 'campaign', 'cumulative', 'funnels', 'leadDays', 'network']);
    expect(Object.keys(page.leadDays[0]).sort()).toEqual(['cplMinor', 'day', 'leads', 'spendMinor']);
    expect(Object.keys(page.cumulative[0]).sort()).toEqual(['day', 'spendMinor']);
    expect(Object.keys(page.byLink[0]).sort()).toEqual(['code', 'id', 'leads', 'name']);
  });

  it('gives the earnings without the payers to a member with settlements.read', async () => {
    await kind('/campaigns', await session(owner.userId), body());
    const m = await t.signUp('viewer');
    await t.member(partner, m.userId, ['campaigns.read', 'settlements.read']);
    const { figures } = (await (await kind('/campaigns?range=all', await session(m.userId))).json()).rows[0];
    expect(Object.keys(figures).sort()).toEqual(['cplMinor', 'leads', 'ltvMinor', 'profitMinor', 'returnMinor', 'roasBp', 'roiBp', 'spendMinor']);
  });

  it('filters the list by the name of a tag', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    expect((await (await kind('/campaigns?tag=Q4', jar)).json()).rows).toHaveLength(1);
    expect((await (await kind('/campaigns?tag=other', jar)).json()).rows).toEqual([]);
  });
});

describe('the campaigns switch and the operator leaf', () => {
  it('answers 404 to a member while the switch is off and still answers the operator', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    await t.app.get(PARTNER_TERMS).setCampaigns(partner, { on: false }, ACTOR);
    expect((await kind('/campaigns', jar)).status).toBe(404);
    expect((await kind('/campaigns', jar, body({ name: 'Off' }))).status).toBe(404);
    const op = await t.request('/v1/console/partners/acme/campaigns?range=all', { token: await operator(['campaigns.read']) });
    expect([op.status, (await op.json()).rows.length]).toEqual([200, 1]);
  });

  it('refuses the operator campaign reads without campaigns.read', async () => {
    const res = await t.request('/v1/console/partners/acme/campaigns?range=all', { token: await operator(['partners.read']) });
    expect(res.status).toBe(403);
  });
});

describe('GET /v1/partner-console/campaigns/:id', () => {
  it('gives the page with its lead days and the funnels over its links', async () => {
    const jar = await session(owner.userId);
    const made = await (await kind('/campaigns', jar, body())).json();
    const page = await (await kind(`/campaigns/${made.id}`, jar)).json();
    expect(page.campaign.id).toBe(made.id);
    expect(page.leadDays.map((d: { day: string }) => d.day)).toEqual([addDays(today, -2), addDays(today, -1), today]);
    expect(page.funnels.map((f: { name: string }) => f.name)).toContain('link');
  });
});

describe('POST /v1/partner-console/campaigns/preview', () => {
  it('converts the days without a write and names the days without a rate', async () => {
    t.rates.set('EUR', addDays(today, -1), '1.1');
    const jar = await session(owner.userId);
    const res = await kind('/campaigns/preview', jar, {
      startsOn: addDays(today, -2),
      endsOn: today,
      currency: 'EUR',
      days: [
        { day: addDays(today, -2), amountMinor: 100 },
        { day: today, amountMinor: 100 },
      ],
    });
    expect(await res.json()).toMatchObject({ usdTotalMinor: 110, noRate: [addDays(today, -2)], leads: null });
    expect((await (await kind('/campaigns', jar)).json()).rows).toEqual([]);
  });
});

describe('GET /v1/partner-console/overview?section=campaigns', () => {
  it('sums the live campaigns for a member with campaigns.read and gives null without it', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    const part = await (await t.call('/v1/partner-console/overview?section=campaigns&range=7d', { host: PARTNER_HOST, jar })).json();
    expect(part.campaigns).toMatchObject({ live: 1, range: { spendMinor: 3000 } });
    const m = await t.signUp('viewer');
    await t.member(partner, m.userId, ['overview.read']);
    const none = await (await t.call('/v1/partner-console/overview?section=campaigns', { host: PARTNER_HOST, jar: await session(m.userId) })).json();
    expect(none.campaigns).toBeNull();
  });

  it('gives null to a member while the campaigns switch is off', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    await t.app.get(PARTNER_TERMS).setCampaigns(partner, { on: false }, ACTOR);
    const part = await (await t.call('/v1/partner-console/overview?section=campaigns&range=7d', { host: PARTNER_HOST, jar })).json();
    expect(part.campaigns).toBeNull();
  });

  it('gives the operator the part only with the operator leaf campaigns.read', async () => {
    const jar = await session(owner.userId);
    await kind('/campaigns', jar, body());
    const part = async (leaves: string[]) => (await (await t.call('/v1/console/partners/acme/overview?section=campaigns&range=7d', { token: await operator(leaves) })).json()).campaigns;
    expect(await part(['partners.read'])).toBeNull();
    expect(await part(['partners.read', 'campaigns.read'])).toMatchObject({ live: 1 });
  });
});
