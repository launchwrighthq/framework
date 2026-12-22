// The twin routes of the Links page: one handler for the member on the partner host and for the
// operator on the operator console.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, PARTNER_TAGS, type PartnerRow, partners } from '../../../src/index.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let owner: { userId: string; token: string };
let partner: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
});
afterEach(async () => {
  await t.close();
});

async function session(userId: string): Promise<Jar> {
  const link = await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
  return (await t.enter(tokenOf(link.url))).jar;
}

const kind = (path: string, jar: Jar, json?: unknown, method?: string) =>
  t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}), ...(method !== undefined ? { method } : {}) });

async function operator(leaves: string[]): Promise<string> {
  const op = await t.signUp(`operator-${leaves.join('-')}`);
  await t.grant(op.userId, leaves);
  return op.token;
}

describe('POST /v1/partner-console/links', () => {
  it('makes a direct link with its web address', async () => {
    const res = await kind('/links', await session(owner.userId), { name: 'Spring', params: [{ name: 'utm_source', required: true }] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ code: 1, name: 'Spring', kind: 'direct', params: [{ name: 'utm_source', enabled: true, required: true }] });
    expect(body.faces).toEqual([]);
  });

  it('answers 403 to a member without links.write', async () => {
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['links.read']);
    expect((await kind('/links', await session(m.userId), { name: 'Spring' })).status).toBe(403);
  });

  it('answers 400 with the code of a bad parameter', async () => {
    const res = await kind('/links', await session(owner.userId), { name: 'Spring', params: [{ name: 'ref' }] });
    expect([res.status, (await res.json()).error.code]).toEqual([400, 'partners.link.param_reserved']);
  });
});

describe('GET /v1/partner-console/links', () => {
  it('gives the member and the operator one list with the counts of the range', async () => {
    const link = await t.link(partner, 'Spring');
    await t.join('friend', (await t.arrive(`/?ref=${link.token}&c=ad-1`)).cookie);
    const member = await (await kind('/links?range=all', await session(owner.userId))).json();
    const op = await t.call('/v1/console/partners/acme/links?range=all', { token: await operator(['partners.read']) });
    expect(op.status).toBe(200);
    expect((await op.json()).rows).toEqual(member.rows);
    expect(member).toMatchObject({ live: 1, max: 100, missingParams: 0, rows: [{ name: 'Spring', counts: { opens: 1, newUsers: 1 } }] });
  });

  it('leaves the revenue of each link out for a member without payments.read', async () => {
    const link = await t.link(partner, 'Spring');
    expect((await (await kind('/links?range=all', await session(owner.userId))).json()).rows[0].counts.revenueMinor).toBe(0);
    const m = await t.signUp('member');
    await t.member(partner, m.userId, ['links.read']);
    const jar = await session(m.userId);
    expect((await (await kind('/links?range=all', jar)).json()).rows[0].counts).not.toHaveProperty('revenueMinor');
    expect((await (await kind(`/links/${link.id}`, jar)).json()).counts).not.toHaveProperty('revenueMinor');
  });

  it('counts the claims that lack a required parameter', async () => {
    const jar = await session(owner.userId);
    const made = await (await kind('/links', jar, { name: 'Ads', params: [{ name: 'utm_source', required: true }] })).json();
    const token = (await t.app.get(PARTNER_LINKS).get(partner, made.id)).token;
    await t.join('bare', (await t.arrive(`/?ref=${token}`)).cookie);
    await t.join('tagged', (await t.arrive(`/?ref=${token}&utm_source=news`)).cookie);
    expect((await (await kind('/links?range=all', jar)).json()).missingParams).toBe(1);
  });

  it('hides a deleted link until the list asks for deleted links', async () => {
    const jar = await session(owner.userId);
    const link = await t.link(partner, 'Old');
    expect((await kind(`/links/${link.id}/archive`, jar, {})).status).toBe(200);
    expect((await (await kind('/links', jar)).json()).rows).toEqual([]);
    expect((await (await kind('/links?deleted=true', jar)).json()).rows).toHaveLength(1);
  });

  it('gives each link its tags and narrows the list by a tag name', async () => {
    const spring = await t.link(partner, 'Spring');
    await t.link(partner, 'Autumn');
    await t.app.get(PARTNER_TAGS).setRow(partner, 'links', spring.id, ['Tracker', 'paid'], { userId: owner.userId, tenantId: TENANT });
    const jar = await session(owner.userId);
    const all = await (await kind('/links?range=all', jar)).json();
    expect(all.rows.map((l: { name: string; tags: Array<{ name: string }> }) => [l.name, l.tags.map((g) => g.name)])).toEqual([
      ['Spring', ['paid', 'Tracker']],
      ['Autumn', []],
    ]);
    // The filter folds the case and the spaces of the name, as the tags do.
    const tagged = await (await kind('/links?range=all&tag=%20tracker', jar)).json();
    expect(tagged.rows.map((l: { name: string }) => l.name)).toEqual(['Spring']);
  });
});

describe('GET /v1/partner-console/links/options', () => {
  it('lists the content targets and the offers of the product', async () => {
    const body = await (await kind('/links/options', await session(owner.userId))).json();
    expect(body).toMatchObject({ targets: [{ name: 'podcast', label: 'Podcast' }], offers: [{ name: 'free_month', needsTarget: false, fields: { properties: { days: { type: 'integer', minimum: 1, maximum: 31 } }, required: ['days'] } }] });
  });
});

describe('GET /v1/partner-console/links/targets', () => {
  it('finds the items of the text, and gives the picked item although the text misses it', async () => {
    const body = await (await kind('/links/targets?kind=podcast&q=road&key=p1', await session(owner.userId))).json();
    expect(body).toEqual({ rows: [{ key: 'p2', title: 'Long Road', art: null }], picked: { key: 'p1', title: 'Night Shift', art: null } });
  });

  it('gives no picked item for a key that is not live', async () => {
    expect((await (await kind('/links/targets?kind=podcast&key=gone', await session(owner.userId))).json()).picked).toBeNull();
  });
});

describe('PATCH /v1/partner-console/links/:id', () => {
  it('changes only the fields that the body names', async () => {
    const jar = await session(owner.userId);
    const link = await t.link(partner, 'Spring');
    const body = await (await kind(`/links/${link.id}`, jar, { target: { kind: 'podcast', key: 'p1' } }, 'PATCH')).json();
    expect(body).toMatchObject({ name: 'Spring', target: { kind: 'podcast', key: 'p1' } });
  });
});
