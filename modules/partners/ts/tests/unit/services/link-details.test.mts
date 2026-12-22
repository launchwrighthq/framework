// What the claim and the click of a partner link keep of an arrival, and what the link opens, through
// the providers of the app: the reader of the link details, the capture, the claim and the click fact.
import { LINK_DETAILS, REFERRAL_CLAIMS, REFERRAL_LINKS, type LinkRow as ReferralLink } from '@launchwrighthq/referrals';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { facts, type LinkRow, links } from '../../../src/schema.mts';
import { PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { type GrowthApp, growthApp, TENANT } from '../../support/growth.mts';
import { actorOf, type LandingsApp, landingsApp } from '../../support/landings.mts';

const TABLE = [
  { name: 'click_id', from: 'fbclid', enabled: true, required: true },
  { name: 'utm_source', from: 'src', enabled: true, required: false },
  { name: 'sub1', enabled: true, required: true },
];

let t: GrowthApp | LandingsApp;
afterEach(async () => {
  await t.close();
});

const set = (link: LinkRow, patch: Partial<LinkRow>) => t.db.update(links).set(patch).where(eq(links.id, link.id));
const referralOf = async (link: LinkRow): Promise<ReferralLink> => (await t.app.get(REFERRAL_LINKS).resolve(TENANT, link.token)) as ReferralLink;
const targetOf = async (link: LinkRow) => t.app.get(LINK_DETAILS).target(await referralOf(link));

describe('the parameter table of a partner link', () => {
  async function table(): Promise<{ app: GrowthApp; link: LinkRow }> {
    const app = await growthApp();
    t = app;
    const link = await app.link(await app.partner((await app.signUp('owner')).userId));
    await set(link, { params: TABLE });
    return { app, link };
  }

  it('gives the claim its click id and its names, and the required name that came empty', async () => {
    const { app, link } = await table();
    const visitor = await app.arrive(`/?ref=${link.token}&fbclid=IwAR_1&src=news&other=x`);
    const userId = await app.join('friend', visitor.cookie);
    const claim = await app.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId);
    expect(claim).toMatchObject({ clickId: 'IwAR_1', params: { utm_source: 'news', fbclid: 'IwAR_1' }, paramsMissing: ['sub1'] });
    expect(claim?.params).not.toHaveProperty('other');
  });

  it('gives the click fact the same click id and names', async () => {
    const { app, link } = await table();
    await app.arrive(`/?ref=${link.token}&fbclid=IwAR_1&src=news&other=x`);
    const [click] = await app.db.select().from(facts).where(eq(facts.kind, 'link.clicked'));
    expect([click?.subject, click?.payload]).toEqual(['k:IwAR_1', { via: 'web', clickId: 'IwAR_1', params: { utm_source: 'news', fbclid: 'IwAR_1' } }]);
  });
});

describe('the target of a partner link', () => {
  it('is the item of the link while the product has it', async () => {
    const app = await growthApp();
    t = app;
    const link = await app.link(await app.partner((await app.signUp('owner')).userId));
    expect(await targetOf(link)).toBeNull();
    await set(link, { target: { kind: 'podcast', key: 'p1', position: 30 } });
    expect(await targetOf(link)).toEqual({ kind: 'podcast', key: 'p1', position: 30 });
    await set(link, { target: { kind: 'podcast', key: 'gone' } });
    expect(await targetOf(link)).toBeNull();
  });

  it('is the item of the landing page for a landing link', async () => {
    const app = await landingsApp();
    t = app;
    const partner = await app.partner((await app.signUp('owner')).userId);
    const link = await app.landingLink(partner, { target: null });
    const landing = await app.liveLanding(partner, ['a']);
    await app.app.get(PARTNER_PLACEMENTS).save(partner, link, { variants: [{ landingId: landing.id, variant: 'a', weight: 100 }] }, actorOf(partner.ownerId));
    expect(await targetOf(link)).toEqual({ kind: 'podcast', key: 'p1' });
  });
});
