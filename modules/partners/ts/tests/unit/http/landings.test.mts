// The twin routes of landings on the partner host: the gallery, publish, the placement of a landing
// link with its weights, and the landing section of the link page.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_MEMBERS } from '../../../src/index.mts';
import { type LinkRow, type PartnerRow, partners } from '../../../src/schema.mts';
import { LANDING_EVENTS, PARTNER_LANDINGS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { actorOf, type Jar, type LandingsApp, landingsApp, PARTNER_HOST, samplePage, TENANT } from '../../support/landings.mts';

const BASE = '/v1/partner-console';

let t: LandingsApp;
let partner: PartnerRow;
let jar: Jar;

const send = (path: string, init: { method?: string; json?: unknown } = {}) => t.call(`${BASE}${path}`, { ...init, host: PARTNER_HOST, jar });

beforeEach(async () => {
  t = await landingsApp();
  const owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
  jar = await t.session(owner.userId);
});

afterEach(async () => {
  await t.close();
});

describe('GET /landings', () => {
  it('lists the own landings and the public ones with their pills', async () => {
    const own = await t.liveLanding(partner, ['a']);
    const house = await t.liveLanding(null, ['a', 'b']);
    await t.app.get(PARTNER_LANDINGS).setVisibility(TENANT, house.id, 'public', actorOf('operator'));
    await t.liveLanding(null, ['c']);
    const body = await (await send('/landings')).json();
    expect(body.rows.map((r: { id: string; pill: string; owner: string; variants: string[] }) => [r.id, r.pill, r.owner, r.variants])).toEqual([
      [house.id, 'public', 'house', ['a', 'b']],
      [own.id, 'live', 'own', ['a']],
    ]);
    expect(body.canBuild).toBe(false);
  });
});

describe('GET /landings/:id/generations', () => {
  it('lists the generations of an own landing and the live one of a public landing', async () => {
    const own = await t.liveLanding(partner, ['a']);
    await t.app.get(PARTNER_LANDINGS).saveDraft(TENANT, own.id, 2, samplePage(['a', 'b']), actorOf(partner.ownerId));
    expect((await (await send(`/landings/${own.id}/generations`)).json()).rows).toEqual([
      { generation: 2, state: 'draft', buildId: null, step: null, createdAt: null },
      { generation: 1, state: 'live', buildId: null, step: null, createdAt: null },
    ]);
    const house = await t.liveLanding(null, ['a']);
    await t.app.get(PARTNER_LANDINGS).setVisibility(TENANT, house.id, 'public', actorOf('operator'));
    expect((await (await send(`/landings/${house.id}/generations`)).json()).rows).toEqual([{ generation: 1, state: 'live', buildId: null, step: null, createdAt: null }]);
  });
});

describe('POST /landings/:id/publish', () => {
  it('asks for a public landing and shows it in review', async () => {
    const made = await t.app.get(PARTNER_LANDINGS).create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast', key: 'p1' }, template: 'generic', page: samplePage(['a']) }, actorOf(partner.ownerId));
    const res = await send(`/landings/${made.id}/publish`, { json: { public: true } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: made.id, pill: 'review', askedFor: 'public' });
  });
});

describe('POST /links of a landing link', () => {
  const body = (landingId: string, weight = 100) => ({ name: 'Page', kind: 'landing', landing: { door: 'telegram', variants: [{ landingId, variant: 'a', weight }] } });

  it('makes the link and its placement in one request', async () => {
    const landing = await t.liveLanding(partner);
    const res = await send('/links', { json: body(landing.id) });
    expect(res.status).toBe(200);
    const made = await res.json();
    const { placement } = await (await send(`/links/${made.id}/landing`)).json();
    expect(placement).toMatchObject({ door: 'telegram', variants: [{ landingId: landing.id, variant: 'a', weight: 100 }] });
    expect(made.faces).toEqual([{ kind: 'landing', url: placement.address }]);
  });

  it('leaves no link when the placement is refused', async () => {
    const landing = await t.liveLanding(partner);
    const res = await send('/links', { json: body(landing.id, 90) });
    expect([res.status, (await res.json()).error.code]).toEqual([400, 'partners.placement.weights']);
    expect((await (await send('/links')).json()).rows).toEqual([]);
  });

  it('keeps the name of the link when a change of the placement is refused', async () => {
    const landing = await t.liveLanding(partner);
    const made = await (await send('/links', { json: body(landing.id) })).json();
    const res = await send(`/links/${made.id}`, { method: 'PATCH', json: { name: 'Other', landing: body(landing.id, 90).landing } });
    expect([res.status, (await (await send(`/links/${made.id}`)).json()).name]).toEqual([400, 'Page']);
    await send(`/links/${made.id}`, { method: 'PATCH', json: { name: 'Other', landing: { door: 'web' } } });
    expect([(await (await send(`/links/${made.id}`)).json()).name, (await (await send(`/links/${made.id}/landing`)).json()).placement.door]).toEqual(['Other', 'web']);
  });
});

describe('PUT /links/:id/landing', () => {
  let link: LinkRow;
  let landingId: string;

  beforeEach(async () => {
    landingId = (await t.liveLanding(partner)).id;
    link = await t.landingLink(partner);
  });

  it('saves the variants and gives the address of the page', async () => {
    const variants = [
      { landingId, variant: 'a', weight: 70 },
      { landingId, variant: 'b', weight: 30 },
    ];
    const res = await send(`/links/${link.id}/landing`, { method: 'PUT', json: { variants, language: 'de', offerDelayS: 5 } });
    expect(res.status).toBe(200);
    const { placement } = await res.json();
    expect(placement).toMatchObject({ door: 'web', secondaryDoor: null, language: 'de', offerDelayS: 5, status: 'live', variants });
    expect(placement.address).toBe(`https://app.example.com/l/${placement.slug}`);
    expect(await (await send(`/links/${link.id}/landing`)).json()).toEqual({ placement });
  });

  it('refuses weights that add up to 110 percent', async () => {
    const variants = [
      { landingId, variant: 'a', weight: 60 },
      { landingId, variant: 'b', weight: 50 },
    ];
    const res = await send(`/links/${link.id}/landing`, { method: 'PUT', json: { variants } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('partners.placement.weights');
  });

  it('gives the funnel of the link per variant, and the paid people with the payments switch on', async () => {
    await send(`/links/${link.id}/landing`, { method: 'PUT', json: { variants: [{ landingId, variant: 'a', weight: 100 }] } });
    const found = await t.app.get(PARTNER_PLACEMENTS).ofLink(link.id);
    await t.app.get(LANDING_EVENTS).record({ tenantId: TENANT, placementId: found?.placement.id ?? '', landingId, variant: 'a', linkId: link.id, visitor: 'v1', kind: 'view' });
    const res = await send(`/links/${link.id}/landing/funnel?range=all`);
    const [row] = (await res.json()).rows;
    expect(row).toMatchObject({ landingId, variant: 'a', steps: { view: 1, cta: 0 }, registered: 0 });
    expect(row).not.toHaveProperty('paid');
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    expect((await (await send(`/links/${link.id}/landing/funnel?range=all`)).json()).rows[0].paid).toBe(0);
  });
});

describe('POST /requests/:id/withdraw of a landing request', () => {
  it('takes the request back for a member who holds landings.write only', async () => {
    const member = (await t.signUp('member')).userId;
    const held = new Set(['landings.write']);
    await t.app.get(PARTNER_MEMBERS).add(partner, { account: member, permissions: [...held] }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held });
    const made = await t.app.get(PARTNER_LANDINGS).create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast', key: 'p1' }, template: 'generic', page: samplePage(['a']) }, actorOf(partner.ownerId));
    const asked = await t.app.get(PARTNER_LANDINGS).publish(TENANT, made.id, 'public', actorOf(partner.ownerId));
    jar = await t.session(member);
    const res = await send(`/requests/${asked.requestId}/withdraw`, { json: {} });
    expect([res.status, (await res.json()).state]).toEqual([200, 'cancelled']);
  });
});
