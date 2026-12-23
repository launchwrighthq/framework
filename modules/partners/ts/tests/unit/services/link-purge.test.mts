// The purge of a link nobody used: its placement, its variants and its join rows go with it, its code
// stays used, and the default link of a bot stays.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botLinks, botReaders, campaignLinks, domainLinks, integrationLinks, landingEvents, landingHolds, landingPlacements, landingPlacementVariants, type LinkRow, links, partnerBots, type PartnerRow, partners } from '../../../src/schema.mts';
import { LANDING_EVENTS, LANDING_HOLDS, PARTNER_LANDINGS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { actorOf, type LandingsApp, landingsApp, SYSTEM, TENANT } from '../../support/landings.mts';

const OFFER = { kind: 'free_month', fields: { days: 30 }, limit: null };

let t: LandingsApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await landingsApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

const service = () => t.app.get(PARTNER_LINKS);

/** A bot of the partner in `state` whose default link is `link`. */
async function botWith(link: LinkRow, state: string): Promise<string> {
  const id = randomUUID();
  await t.db.insert(partnerBots).values({ id, tenantId: TENANT, partnerId: partner.id, name: 'Night stories', suggestedUsername: 'night_stories_bot', linkId: link.id, state, createdBy: 'test' });
  await t.db.insert(botLinks).values({ tenantId: TENANT, linkId: link.id, botId: id });
  return id;
}

describe('PartnerLinkService.purge', () => {
  it('deletes the placement and every row of the link, and its landing can retire', async () => {
    const landing = await t.liveLanding(partner);
    const link = await t.landingLink(partner, { offer: OFFER });
    const placements = t.app.get(PARTNER_PLACEMENTS);
    const placement = await placements.save(partner, link, { variants: [{ landingId: landing.id, variant: 'a', weight: 100 }] }, actorOf(partner.ownerId));
    await t.app.get(LANDING_EVENTS).record({ tenantId: TENANT, placementId: placement.id, landingId: landing.id, variant: 'a', linkId: link.id, visitor: 'v1', kind: 'view' });
    await t.app.get(LANDING_HOLDS).hold({ placement, landingId: landing.id, variant: 'a', visitor: 'v1', offer: OFFER });
    const join = { tenantId: TENANT, linkId: link.id };
    await t.db.insert(campaignLinks).values({ ...join, campaignId: randomUUID() });
    await t.db.insert(integrationLinks).values({ ...join, integrationId: randomUUID() });
    await t.db.insert(domainLinks).values({ ...join, domainId: randomUUID() });
    await service().purge(partner, link.id, SYSTEM);
    for (const table of [landingPlacements, campaignLinks, integrationLinks, domainLinks, landingEvents, landingHolds]) {
      expect(await t.db.select({ id: table.id }).from(table).where(eq(table.linkId, link.id))).toEqual([]);
    }
    expect(await t.db.select().from(landingPlacementVariants).where(eq(landingPlacementVariants.placementId, placement.id))).toEqual([]);
    const retired = await t.app.get(PARTNER_LANDINGS).retire(TENANT, landing.id, (tx, id) => placements.inUse(tx, id), SYSTEM);
    expect(retired.state).toBe('retired');
  });

  it('refuses the default link of a bot and takes it once the bot is deleted', async () => {
    const link = await service().create(partner, { name: 'Bot' }, SYSTEM);
    const bot = await botWith(link, 'active');
    await expect(service().purge(partner, link.id, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.link.bot_default' });
    expect((await service().get(partner, link.id)).id).toBe(link.id);
    await t.db.update(partnerBots).set({ state: 'deleted' }).where(eq(partnerBots.id, bot));
    await t.db.insert(botReaders).values({ tenantId: TENANT, botId: bot, tgUserId: '7', linkId: link.id });
    await service().purge(partner, link.id, SYSTEM);
    expect((await t.db.select().from(partnerBots).where(eq(partnerBots.id, bot)))[0]?.linkId).toBeNull();
    expect((await t.db.select().from(botReaders)).map((r) => r.linkId)).toEqual([null]);
  });

  it('never gives the code of a purged link again', async () => {
    const old = await service().create(partner, { name: 'Old' }, SYSTEM);
    await t.db.update(partners).set({ lastLinkCode: 0 }).where(eq(partners.id, partner.id));
    await service().purge(partner, old.id, SYSTEM);
    expect((await t.db.select().from(partners).where(eq(partners.id, partner.id)))[0]?.lastLinkCode).toBe(old.code);
    expect(await t.db.select().from(links).where(eq(links.id, old.id))).toEqual([]);
    expect((await service().create(partner, { name: 'New' }, SYSTEM)).code).toBe(old.code + 1);
  });
});
