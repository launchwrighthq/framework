// Partner broadcasts: the audience never leaves the users of the partner, a bot narrows it to its
// readers and sends it, a link, a bot or a criterion of another reach is refused, and the draft makes
// the words of each locale with its button, offer and art.
import { asTenant, currentTenant } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { botReaders, type PartnerRow, partners } from '../../../src/schema.mts';
import { BROADCAST_ART_SOURCES, BROADCAST_DESTINATIONS } from '../../../src/services/broadcasts-registries.mts';
import { PARTNER_BROADCASTS } from '../../../src/services/broadcasts-setup.mts';
import { type BroadcastsApp, broadcastsApp, SYSTEM } from '../../support/broadcasts.mts';

let t: BroadcastsApp;
let partner: PartnerRow;
let other: PartnerRow;
beforeEach(async () => {
  t = await broadcastsApp();
  partner = await t.livePartner((await t.signUp('owner')).userId, 'acme');
  other = await t.livePartner((await t.signUp('rival')).userId, 'rival');
});
afterEach(async () => {
  await t.close();
});

const actor = () => ({ ...SYSTEM, userId: partner.ownerId });
const draft = (extra: Record<string, unknown> = {}) => ({ channel: 'telegram' as const, body: 'New episodes tonight', ...extra });

describe('PartnerBroadcastService', () => {
  it('counts only the users who came through the links of the partner', async () => {
    const own = await t.usersOf(partner, 2, { locale: 'de' });
    await t.usersOf(partner, 1, { state: 'rejected' });
    await t.usersOf(other, 3, { locale: 'de' });
    await t.signUp('stranger');
    const service = t.app.get(PARTNER_BROADCASTS);
    expect(await service.count(partner, { channel: 'telegram' })).toBe(own.userIds.length);
    expect(await service.count(partner, { channel: 'telegram', criteria: { locales: ['de'] } })).toBe(own.userIds.length);
    const made = await service.create(partner, draft(), actor());
    const campaign = await t.campaigns.get(partner.tenantId, made.campaignId);
    expect(await t.campaigns.people(partner.tenantId, campaign.audience)).toEqual([...own.userIds].sort());
  });

  it('narrows the audience to the links that the draft names', async () => {
    const first = await t.usersOf(partner, 2);
    await t.usersOf(partner, 3);
    expect(await t.app.get(PARTNER_BROADCASTS).count(partner, { channel: 'telegram', links: [first.linkId] })).toBe(first.userIds.length);
  });

  it('narrows the audience to the readers of one bot and sends through its lease', async () => {
    const own = await t.usersOf(partner, 3);
    const [reader, blocked] = own.userIds as [string, string, string];
    const bot = await t.botOf(partner, [reader, blocked]);
    await t.db.update(botReaders).set({ blockedAt: new Date() }).where(eq(botReaders.userId, blocked));
    const made = await t.app.get(PARTNER_BROADCASTS).create(partner, draft({ bot: bot.id }), actor());
    const campaign = await t.campaigns.get(partner.tenantId, made.campaignId);
    expect([campaign.sender, await t.campaigns.people(partner.tenantId, campaign.audience)]).toEqual([bot.leaseId, [reader]]);
  });

  it('refuses a link, a bot or a criterion that reaches past the partner', async () => {
    const theirs = await t.usersOf(other, 1);
    const theirBot = await t.botOf(other, theirs.userIds);
    const service = t.app.get(PARTNER_BROADCASTS);
    await expect(service.create(partner, draft({ links: [theirs.linkId] }), actor())).rejects.toMatchObject({ status: 400, code: 'partners.broadcast.link' });
    await expect(service.create(partner, draft({ bot: theirBot.id }), actor())).rejects.toMatchObject({ status: 400, code: 'partners.broadcast.bot' });
    await expect(service.create(partner, draft({ criteria: { tenants: [partner.tenantId] } }), actor())).rejects.toMatchObject({ status: 400, code: 'partners.broadcast.criterion' });
    await expect(service.create(partner, draft({ channel: 'webpush', bot: theirBot.id }), actor())).rejects.toMatchObject({ status: 400, code: 'partners.broadcast.bot' });
  });

  it('makes the words of each locale with the button, the offer and the art', async () => {
    const service = t.app.get(PARTNER_BROADCASTS);
    const made = await service.create(
      partner,
      draft({
        title: 'Tonight',
        translations: { de: { title: 'Heute', body: 'Neue Folgen', buttonLabel: 'Ansehen' } },
        button: { label: 'Watch', destination: 'shop' },
        offer: { kind: 'free_month', fields: { days: 7 } },
        art: { kind: 'upload', url: 'https://cdn.example.com/a.png' },
      }),
      actor(),
    );
    const campaign = await t.campaigns.get(partner.tenantId, made.campaignId);
    const image = 'https://cdn.example.com/a.png';
    expect(campaign.words).toEqual({
      fallback: 'en',
      byLocale: {
        en: { title: 'Tonight', text: 'New episodes tonight', action: { label: 'Watch', url: '/shop?offer=free_month' }, image },
        de: { title: 'Heute', text: 'Neue Folgen', action: { label: 'Ansehen', url: '/shop?offer=free_month' }, image },
      },
    });
  });

  it('asks the art source and the destination of the product as the tenant of the partner', async () => {
    const seen: Array<string | undefined> = [];
    t.app.get(BROADCAST_ART_SOURCES).register({ name: 'covers', label: 'Covers', resolve: async () => (seen.push(currentTenant()), 'https://cdn.example.com/c.png') });
    t.app.get(BROADCAST_DESTINATIONS).register({ name: 'club', label: 'Club', url: async () => (seen.push(currentTenant()), '/club') });
    const input = draft({ art: { kind: 'source', source: 'covers', key: 'c1' }, button: { label: 'Open', destination: 'club' } });
    await asTenant(other.id, () => t.app.get(PARTNER_BROADCASTS).create(partner, input, actor()));
    expect(seen).toEqual([partner.tenantId, partner.tenantId]);
  });

  it('refuses an offer for a house partner and an unknown destination', async () => {
    const [house] = await t.db.update(partners).set({ house: true }).where(eq(partners.id, partner.id)).returning();
    const service = t.app.get(PARTNER_BROADCASTS);
    await expect(service.create(house as PartnerRow, draft({ offer: { kind: 'free_month', fields: { days: 7 } } }), actor())).rejects.toMatchObject({ status: 409, code: 'partners.broadcast.offer_house' });
    await expect(service.create(partner, draft({ button: { label: 'Go', destination: 'nowhere' } }), actor())).rejects.toMatchObject({ status: 400, code: 'partners.broadcast.button' });
  });
});
