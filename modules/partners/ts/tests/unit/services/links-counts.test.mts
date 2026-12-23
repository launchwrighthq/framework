import { claims } from '@launchwrighthq/referrals/schema';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { linkCounts } from '../../../src/services/links-counts.mts';
import { type GrowthApp, growthApp } from '../../support/growth.mts';

const ALL_TIME = { from: null, to: null };

let t: GrowthApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

describe('linkCounts', () => {
  it('counts the claims that recorded a missing parameter, per link', async () => {
    const [ads, plain] = [await t.link(partner, 'Ads'), await t.link(partner, 'Plain')];
    const lacking = await t.join('lacking', (await t.arrive(`/?ref=${ads.token}`)).cookie);
    await t.join('complete', (await t.arrive(`/?ref=${ads.token}`)).cookie);
    await t.join('other', (await t.arrive(`/?ref=${plain.token}`)).cookie);
    await t.db.update(claims).set({ paramsMissing: ['click_id'] }).where(eq(claims.inviteeId, lacking));
    const out = await linkCounts(t.db, partner, [ads, plain], ALL_TIME, new Set());
    expect([ads, plain].map((l) => [out.get(l.id)?.newUsers, out.get(l.id)?.missingParams])).toEqual([[2, 1], [1, 0]]);
  });
});
