// The overlap rule under two replicas: on the test Postgres, two pools save a campaign over one link
// and overlapping days at once, and the partner lock lets exactly one stand.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { referralsTables } from '@launchwrighthq/referrals';
import { afterAll, describe, expect, it } from 'vitest';
import { campaigns, campaignSpendDays, partnersTables } from '../../../src/schema.mts';
import { ACTOR, campaignServices, FakeRates, insertLink, insertPartner } from '../../support/campaigns.mts';

const worker = await committedDb({ tables: [...referralsTables, ...partnersTables] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

async function replica(rates: FakeRates) {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  return campaignServices(db, undefined, rates);
}

describe('CampaignService.create under two replicas', () => {
  it('keeps one campaign when two replicas save one link over overlapping days', async () => {
    const rates = new FakeRates().set('EUR', '2026-12-01', '1.08');
    const [a, b] = [await replica(rates), await replica(rates)];
    const partner = await insertPartner(a.db);
    const link = await insertLink(a.db, partner);
    const draft = (name: string, startsOn: string) => ({ name, linkIds: [link], startsOn, endsOn: '2026-12-12', currency: 'EUR', split: 'even' as const, amountMinor: 9000n });
    const out = await Promise.allSettled([a.campaigns.create(partner, draft('A', '2026-12-10'), ACTOR), b.campaigns.create(partner, draft('B', '2026-12-11'), ACTOR)]);
    expect(out.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(out.find((o) => o.status === 'rejected')).toMatchObject({ reason: { code: 'partners.campaign.overlap' } });
    const rows = await a.db.select({ id: campaigns.id }).from(campaigns);
    expect(rows).toHaveLength(1);
    // The stored days convert at the rate of Dec 1, the nearest earlier day with one.
    const days = await a.db.select({ rateDay: campaignSpendDays.rateDay, rate: campaignSpendDays.rate }).from(campaignSpendDays);
    expect(new Set(days.map((d) => `${d.rateDay} ${d.rate}`))).toEqual(new Set(['2026-12-01 1.08']));
  });
});
