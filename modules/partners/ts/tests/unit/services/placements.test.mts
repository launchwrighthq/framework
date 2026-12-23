// PlacementService on the landing tables: a landing link shows live variants of one item whose
// weights add up to 100, and a visitor keeps one variant.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT } from '@launchwrighthq/audit';
import { withTx } from '@launchwrighthq/db';
import type { PartnerRow } from '../../../src/schema.mts';
import { setLandingAccess } from '../../../src/services/landing-access.mts';
import { PARTNER_LANDINGS, PARTNER_PLACEMENTS } from '../../../src/services/landings-provider.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { stickyPick, variantFor } from '../../../src/services/placements.mts';
import { actorOf, type LandingsApp, landingsApp, samplePage, TENANT } from '../../support/landings.mts';

describe('stickyPick', () => {
  const items = [
    { id: 'a', weight: 70 },
    { id: 'b', weight: 30 },
  ];

  it('gives one visitor the same variant on every call', () => {
    const first = variantFor(items, 'placement-1', 'visitor-1');
    for (let i = 0; i < 50; i += 1) expect(variantFor(items, 'placement-1', 'visitor-1')).toBe(first);
  });

  it('splits the visitors by the weights', () => {
    // 2000 visitors at 70/30: the share of `a` stays within 4 points of 70 %.
    let a = 0;
    for (let i = 0; i < 2000; i += 1) if (stickyPick(items, `p:visitor-${i}`)?.id === 'a') a += 1;
    expect(Math.abs(a / 2000 - 0.7)).toBeLessThan(0.04);
  });

  it('never picks an item of weight zero and gives null for no item', () => {
    for (let i = 0; i < 200; i += 1) expect(stickyPick([{ id: 'x', weight: 0 }, ...items], `k${i}`)?.id).not.toBe('x');
    expect(stickyPick([], 'k')).toBeNull();
  });
});

describe('PlacementService.save', () => {
  let t: LandingsApp;
  let partner: PartnerRow;

  beforeEach(async () => {
    t = await landingsApp();
    partner = await t.partner((await t.signUp('owner')).userId);
  });

  afterEach(async () => {
    await t.close();
  });

  const save = async (variants: Array<{ landingId: string; variant: string; weight: number }>, extra = {}) =>
    t.app.get(PARTNER_PLACEMENTS).save(partner, await t.landingLink(partner), { variants, ...extra }, actorOf(partner.ownerId));

  it('writes a placement with a slug and serves its variants', async () => {
    const landing = await t.liveLanding(partner);
    const placement = await save([
      { landingId: landing.id, variant: 'a', weight: 60 },
      { landingId: landing.id, variant: 'b', weight: 40 },
    ]);
    expect(placement.slug).toMatch(/^[a-z0-9]{8}$/);
    expect(placement.subject).toEqual({ kind: 'podcast', key: 'p1' });
    const served = await t.app.get(PARTNER_PLACEMENTS).served(placement.id);
    expect(served.map((v) => [v.variant, v.weight])).toEqual([
      ['a', 60],
      ['b', 40],
    ]);
  });

  it('writes a new link and its placement together, or neither of them', async () => {
    const landing = await t.liveLanding(partner);
    const placements = t.app.get(PARTNER_PLACEMENTS);
    const service = t.app.get(PARTNER_LINKS);
    const actor = actorOf(partner.ownerId);
    const make = (variant: string) =>
      placements.withLink(partner, (tx) => withTx(service, tx).create(partner, { name: `Page ${variant}`, kind: 'landing' }, actor), { variants: [{ landingId: landing.id, variant, weight: 100 }] }, actor);
    await expect(make('z')).rejects.toMatchObject({ code: 'partners.placement.variant' });
    expect(await service.rows(partner.id)).toEqual([]);
    const link = await make('a');
    expect((await service.rows(partner.id)).map((l) => l.id)).toEqual([link.id]);
    expect((await placements.ofLink(link.id))?.variants).toEqual([{ landingId: landing.id, variant: 'a', weight: 100 }]);
  });

  it('refuses weights that do not add up to 100', async () => {
    const landing = await t.liveLanding(partner);
    await expect(
      save([
        { landingId: landing.id, variant: 'a', weight: 60 },
        { landingId: landing.id, variant: 'b', weight: 50 },
      ]),
    ).rejects.toMatchObject({ status: 400, code: 'partners.placement.weights', context: { sum: 110 } });
  });

  it('refuses a variant that the live page does not hold', async () => {
    const landing = await t.liveLanding(partner, ['a']);
    await expect(save([{ landingId: landing.id, variant: 'c', weight: 100 }])).rejects.toMatchObject({ code: 'partners.placement.variant' });
  });

  it('refuses a draft landing and a private landing of another partner', async () => {
    const draft = await t.app.get(PARTNER_LANDINGS).create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast', key: 'p1' }, template: 'generic', page: samplePage() }, actorOf(partner.ownerId));
    await expect(save([{ landingId: draft.id, variant: 'a', weight: 100 }])).rejects.toMatchObject({ code: 'partners.placement.variant' });
    const other = await t.partner((await t.signUp('other')).userId, 'other');
    const theirs = await t.liveLanding(other);
    await expect(save([{ landingId: theirs.id, variant: 'a', weight: 100 }])).rejects.toMatchObject({ status: 404, code: 'partners.landing.unknown' });
  });

  it('refuses variants of two items and a second button on the first door', async () => {
    const one = await t.liveLanding(partner, ['a'], 'p1');
    const two = await t.liveLanding(null, ['a'], 'p1');
    await t.app.get(PARTNER_LANDINGS).setVisibility(TENANT, two.id, 'public', actorOf('operator'));
    const variants = [
      { landingId: one.id, variant: 'a', weight: 50 },
      { landingId: two.id, variant: 'a', weight: 50 },
    ];
    await expect(save(variants, { door: 'web', secondaryDoor: 'web' })).rejects.toMatchObject({ code: 'partners.placement.same_door' });
    const elsewhere = await t.app.get(PARTNER_LANDINGS).create({ tenantId: TENANT, partnerId: partner.id, subject: { kind: 'podcast', key: 'p2' }, template: 'generic', page: samplePage(['a']) }, actorOf(partner.ownerId));
    await t.app.get(PARTNER_LANDINGS).publish(TENANT, elsewhere.id, 'private', actorOf(partner.ownerId));
    await expect(save([variants[0] as (typeof variants)[0], { landingId: elsewhere.id, variant: 'a', weight: 50 }])).rejects.toMatchObject({ code: 'partners.placement.subject' });
  });

  it('refuses a door outside the landing access of the partner', async () => {
    const landing = await t.liveLanding(partner, ['a']);
    await setLandingAccess(t.db, t.app.get(AUDIT), partner, { doors: ['telegram'] }, ['generic'], actorOf('operator'), t.clock.date());
    const variants = [{ landingId: landing.id, variant: 'a', weight: 100 }];
    await expect(save(variants)).rejects.toMatchObject({ status: 400, code: 'partners.placement.door', context: { door: 'web', allowed: ['telegram'] } });
    await expect(save(variants, { door: 'telegram', secondaryDoor: 'pwa' })).rejects.toMatchObject({ code: 'partners.placement.door', context: { door: 'pwa' } });
    expect((await save(variants, { door: 'telegram' })).door).toBe('telegram');
  });

  it('refuses a link that is not a landing link', async () => {
    const landing = await t.liveLanding(partner);
    const direct = await t.landingLink(partner, { kind: 'direct' });
    await expect(t.app.get(PARTNER_PLACEMENTS).save(partner, direct, { variants: [{ landingId: landing.id, variant: 'a', weight: 100 }] }, actorOf(partner.ownerId))).rejects.toMatchObject({
      code: 'partners.placement.link_kind',
    });
  });
});
