import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  botLinks,
  campaignLinks,
  domainLinks,
  integrationLinks,
  landingPlacements,
  landingPlacementVariants,
  LINK_CODES_SQL,
  LINK_ORPHANS_SQL,
  type PartnerRow,
  partners,
} from '../../src/schema.mts';
import { PARTNER_LINKS } from '../../src/services/registries-tokens.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../support/growth.mts';

const CHILDREN = [integrationLinks, campaignLinks, domainLinks, botLinks, landingPlacements, landingPlacementVariants];

let t: GrowthApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

/** One row under `linkId` in each table that names a link. */
async function addChildren(linkId: string): Promise<void> {
  const base = { tenantId: TENANT, linkId };
  await t.db.insert(integrationLinks).values({ ...base, integrationId: randomUUID() });
  await t.db.insert(campaignLinks).values({ ...base, campaignId: randomUUID() });
  await t.db.insert(domainLinks).values({ ...base, domainId: randomUUID() });
  await t.db.insert(botLinks).values({ ...base, botId: randomUUID() });
  const placementId = randomUUID();
  await t.db.insert(landingPlacements).values({ ...base, id: placementId, partnerId: partner.id, slug: placementId.slice(0, 8), subject: { kind: 'podcast', key: 'p1' }, createdBy: 'test' });
  await t.db.insert(landingPlacementVariants).values({ tenantId: TENANT, placementId, landingId: randomUUID(), variant: 'a', weight: 100 });
}

const counts = () => Promise.all(CHILDREN.map((c) => t.db.$count(c)));

/** The foreign keys to a link or a placement: the statements that drop them and that add them again. */
async function linkKeys(): Promise<{ drop: string; add: string }[]> {
  const found = await t.db.execute(sql`select conrelid::regclass::text as "table", conname as name, pg_get_constraintdef(oid) as def from pg_constraint
    where contype = 'f' and confrelid in ('partners_links'::regclass, 'partners_landing_placements'::regclass)`);
  const rows = (found as unknown as { rows: { table: string; name: string; def: string }[] }).rows;
  return rows.map((k) => ({ drop: `ALTER TABLE ${k.table} DROP CONSTRAINT ${k.name}`, add: `ALTER TABLE ${k.table} ADD CONSTRAINT ${k.name} ${k.def}` }));
}

describe('the tables that name a partner link', () => {
  it('lose their rows with a purged link and keep the rows of another link', async () => {
    const [gone, kept] = [await t.link(partner), await t.link(partner)];
    await addChildren(gone.id);
    await addChildren(kept.id);
    await t.app.get(PARTNER_LINKS).purge(partner, gone.id, SYSTEM);
    expect(await counts()).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('refuse a row of a link that does not exist', async () => {
    const orphan = t.db.insert(integrationLinks).values({ tenantId: TENANT, integrationId: randomUUID(), linkId: randomUUID() });
    await expect(orphan).rejects.toMatchObject({ cause: { code: '23503' } });
  });
});

describe('LINK_ORPHANS_SQL', () => {
  it('deletes the rows of purged links, so the foreign keys can follow', async () => {
    await addChildren((await t.link(partner)).id);
    const keys = await linkKeys();
    expect(keys).toHaveLength(6);
    for (const key of keys) await t.db.execute(sql.raw(key.drop));
    await addChildren(randomUUID());
    expect(await counts()).toEqual([2, 2, 2, 2, 2, 2]);
    await t.db.execute(sql.raw(LINK_ORPHANS_SQL));
    expect(await counts()).toEqual([1, 1, 1, 1, 1, 1]);
    for (const key of keys) await t.db.execute(sql.raw(key.add));
    expect(await linkKeys()).toHaveLength(6);
  });
});

describe('LINK_CODES_SQL', () => {
  it('sets the highest link code of a partner and never lowers it', async () => {
    await t.link(partner);
    await t.link(partner);
    const codeAfter = async (before: number) => {
      await t.db.update(partners).set({ lastLinkCode: before }).where(eq(partners.id, partner.id));
      await t.db.execute(sql.raw(LINK_CODES_SQL));
      const [row] = await t.db.select({ code: partners.lastLinkCode }).from(partners).where(eq(partners.id, partner.id));
      return row?.code;
    };
    expect([await codeAfter(0), await codeAfter(9)]).toEqual([2, 9]);
  });
});
