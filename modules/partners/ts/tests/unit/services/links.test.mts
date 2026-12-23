import { AUDIT } from '@launchwrighthq/audit';
import { REFERRAL_LINKS } from '@launchwrighthq/referrals';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { partnerBots, partners as partnersTable, type PartnerBotRow, type PartnerRow } from '../../../src/schema.mts';
import { PARTNER_BOT_LINKS } from '../../../src/services/bots-setup.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';
import { eq } from 'drizzle-orm';

let t: GrowthApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

const links = () => t.app.get(PARTNER_LINKS);

async function bot(): Promise<PartnerBotRow> {
  const [row] = await t.db.insert(partnerBots).values({ tenantId: TENANT, partnerId: partner.id, name: 'Night bot', suggestedUsername: 'night_bot', createdBy: partner.ownerId }).returning();
  return row as PartnerBotRow;
}

describe('the links of the app and of a bot', () => {
  it('count codes together and never give the code of a purged link again', async () => {
    const first = await links().create(partner, { name: 'Web' }, SYSTEM);
    const second = await t.app.get(PARTNER_BOT_LINKS).create(partner, await bot(), { name: 'Bot' }, SYSTEM);
    const third = await links().create(partner, { name: 'Gone' }, SYSTEM);
    await links().purge(partner, third.id, SYSTEM);
    const fourth = await links().create(partner, { name: 'Next' }, SYSTEM);
    expect([first.code, second.code, third.code, fourth.code]).toEqual([1, 2, 3, 4]);
  });

  it('share the cap that the partner row holds now', async () => {
    const night = await bot();
    await t.db.update(partnersTable).set({ maxLinks: 1 }).where(eq(partnersTable.id, partner.id));
    // The caller read the partner before the operator changed the cap.
    await links().create(partner, { name: 'One' }, SYSTEM);
    const refusal = { status: 409, code: 'partners.link.cap' };
    await expect(links().create(partner, { name: 'Two' }, SYSTEM)).rejects.toMatchObject(refusal);
    await expect(t.app.get(PARTNER_BOT_LINKS).create(partner, night, { name: 'Two' }, SYSTEM)).rejects.toMatchObject(refusal);
  });
});

describe('PartnerLinkService.create', () => {
  it('numbers the links of a partner and gives each a partner token of referrals', async () => {
    const [first, second] = [await links().create(partner, { name: 'Spring' }, SYSTEM), await links().create(partner, { name: 'Summer' }, SYSTEM)];
    expect([first.code, second.code, first.kind, first.params]).toEqual([1, 2, 'direct', [{ name: 'click_id', enabled: true, required: false }]]);
    expect(await t.app.get(REFERRAL_LINKS).resolve(TENANT, first.token)).toMatchObject({ kind: 'partner', partnerLinkId: first.id, ownerId: partner.ownerId });
    expect((await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.link.create', limit: 5 })).rows).toHaveLength(2);
  });

  it('refuses a link over the cap of the partner', async () => {
    await t.db.update(partnersTable).set({ maxLinks: 1 }).where(eq(partnersTable.id, partner.id));
    const capped = { ...partner, maxLinks: 1 };
    await links().create(capped, { name: 'One' }, SYSTEM);
    await expect(links().create(capped, { name: 'Two' }, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.link.cap' });
  });

  it('refuses a bot link until custom bots exist', async () => {
    await expect(links().create(partner, { name: 'Bot', kind: 'bot' }, SYSTEM)).rejects.toMatchObject({ code: 'partners.link.kind' });
  });

  it('makes a landing link with no target', async () => {
    const made = await links().create(partner, { name: 'Page', kind: 'landing' }, SYSTEM);
    expect([made.kind, made.target]).toEqual(['landing', null]);
  });

  it('keeps a target of the product and refuses an unknown item', async () => {
    const made = await links().create(partner, { name: 'Show', target: { kind: 'podcast', key: 'p2', position: 30 } }, SYSTEM);
    expect(made.target).toEqual({ kind: 'podcast', key: 'p2', position: 30 });
    await expect(links().create(partner, { name: 'Gone', target: { kind: 'podcast', key: 'p9' } }, SYSTEM)).rejects.toMatchObject({ code: 'partners.link.target' });
  });

  it('checks the fields of an offer and refuses an offer of a house partner', async () => {
    const made = await links().create(partner, { name: 'Gift', offer: { kind: 'free_month', fields: { days: 7 }, limit: 100 } }, SYSTEM);
    expect(made.offer).toEqual({ kind: 'free_month', fields: { days: 7 }, limit: 100 });
    await expect(links().create(partner, { name: 'Bad', offer: { kind: 'free_month', fields: { days: 90 }, limit: null } }, SYSTEM)).rejects.toMatchObject({ code: 'partners.link.offer_fields' });
    await expect(links().create({ ...partner, house: true }, { name: 'House', offer: { kind: 'free_month', fields: { days: 7 }, limit: null } }, SYSTEM)).rejects.toMatchObject({ code: 'partners.link.offer_house' });
  });
});

describe('PartnerLinkService.update', () => {
  it('changes the name and the parameters and keeps the code and the token', async () => {
    const made = await links().create(partner, { name: 'Spring' }, SYSTEM);
    const params = [{ name: 'utm_source', enabled: true, required: true }, { name: 'click_id', from: 'gclid', enabled: true, required: false }];
    const out = await links().update(partner, made.id, { name: 'Autumn', params }, SYSTEM);
    expect([out.name, out.params, out.code, out.token]).toEqual(['Autumn', params, made.code, made.token]);
  });
});

describe('PartnerLinkService archive, restore and purge', () => {
  it('archives and restores a link inside the cap', async () => {
    const made = await links().create(partner, { name: 'Spring' }, SYSTEM);
    expect((await links().archive(partner, made.id, SYSTEM)).archivedAt).not.toBeNull();
    expect(await links().rows(partner.id)).toEqual([]);
    expect((await links().restore(partner, made.id, SYSTEM)).archivedAt).toBeNull();
  });

  it('purges an unused link with its token and refuses a link that somebody joined through', async () => {
    const unused = await links().create(partner, { name: 'Unused' }, SYSTEM);
    await links().purge(partner, unused.id, SYSTEM);
    expect(await t.app.get(REFERRAL_LINKS).resolve(TENANT, unused.token)).toBeUndefined();
    const used = await links().create(partner, { name: 'Used' }, SYSTEM);
    const visitor = await t.arrive(`/?ref=${used.token}`);
    await t.join('friend', visitor.cookie);
    await expect(links().purge(partner, used.id, SYSTEM)).rejects.toMatchObject({ status: 409, code: 'partners.link.history' });
  });
});
