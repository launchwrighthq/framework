import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { campaigns, campaignSpendDays, type PartnerRow } from '../../../src/schema.mts';
import type { CampaignDraft } from '../../../src/services/campaigns-rules.mts';
import { ACTOR, type CampaignWorld, campaignWorld, fxCampaignWorld, insertLink, insertPartner } from '../../support/campaigns.mts';

let w: CampaignWorld;
let partner: PartnerRow;
let link: string;
beforeEach(async () => {
  w = await campaignWorld();
  partner = await insertPartner(w.db);
  link = await insertLink(w.db, partner);
});

/** A draft over Dec 10 to Dec 12, the clock being Dec 14. */
const draft = (over: Partial<CampaignDraft> = {}): CampaignDraft => ({
  name: 'Winter push',
  linkIds: [link],
  startsOn: '2026-12-10',
  endsOn: '2026-12-12',
  currency: 'USD',
  split: 'even',
  amountMinor: 3000n,
  ...over,
});

describe('CampaignService.create', () => {
  it('spreads an even EUR budget and converts each day at its own rate', async () => {
    w.rates.set('EUR', '2026-12-10', '1.1').set('EUR', '2026-12-11', '1.2');
    const made = await w.campaigns.create(partner, draft({ currency: 'EUR' }), ACTOR);
    const days = await w.campaigns.spendDays(made.id);
    // Dec 12 has no rate of its own and takes the rate of Dec 11.
    expect(days.map((d) => [d.day, d.amountMinor, d.usdMinor, d.rate, d.rateDay])).toEqual([
      ['2026-12-10', '1000', 1100, '1.1', '2026-12-10'],
      ['2026-12-11', '1000', 1200, '1.2', '2026-12-11'],
      ['2026-12-12', '1000', 1200, '1.2', '2026-12-11'],
    ]);
  });

  it('refuses a day with no earlier rate and writes no campaign', async () => {
    w.rates.set('EUR', '2026-12-11', '1.2');
    await expect(w.campaigns.create(partner, draft({ currency: 'EUR' }), ACTOR)).rejects.toMatchObject({ status: 422, code: 'partners.campaign.no_rate', context: { days: ['2026-12-10'] } });
    expect(await w.db.select().from(campaigns)).toEqual([]);
  });

  it('refuses a link that another campaign holds on an overlapping day', async () => {
    await w.campaigns.create(partner, draft(), ACTOR);
    await expect(w.campaigns.create(partner, draft({ startsOn: '2026-12-12', endsOn: null }), ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.campaign.overlap' });
    const next = await w.campaigns.create(partner, draft({ startsOn: '2026-12-13', endsOn: null }), ACTOR);
    expect(next.startsOn).toBe('2026-12-13');
  });

  it('counts an archived campaign in the overlap rule', async () => {
    const old = await w.campaigns.create(partner, draft(), ACTOR);
    await w.campaigns.archive(partner, old.id, ACTOR);
    await expect(w.campaigns.create(partner, draft(), ACTOR)).rejects.toMatchObject({ code: 'partners.campaign.overlap', context: { archived: true } });
  });

  it('refuses a link of another partner', async () => {
    const other = await insertLink(w.db, await insertPartner(w.db));
    await expect(w.campaigns.create(partner, draft({ linkIds: [other] }), ACTOR)).rejects.toMatchObject({ status: 400, code: 'partners.campaign.links' });
  });

  it('sets the tags of the new campaign in its transaction', async () => {
    const made = await w.campaigns.create(partner, draft(), ACTOR, ['Q4', 'promo']);
    expect((await w.tags.ofRows('campaigns', [made.id])).get(made.id)?.map((t) => t.name)).toEqual(['promo', 'Q4']);
  });
});

describe('CampaignService.update', () => {
  it('keeps the stored daily days inside the new days when the draft sends none', async () => {
    const made = await w.campaigns.create(
      partner,
      draft({
        split: 'daily',
        days: [
          { day: '2026-12-10', amountMinor: 100n },
          { day: '2026-12-12', amountMinor: 300n },
        ],
      }),
      ACTOR,
    );
    await w.campaigns.update(partner, made.id, draft({ split: 'daily', startsOn: '2026-12-11', days: undefined }), ACTOR);
    expect((await w.campaigns.spendDays(made.id)).map((d) => [d.day, d.usdMinor])).toEqual([['2026-12-12', 300]]);
  });

  it('refuses a change to an archived campaign', async () => {
    const made = await w.campaigns.create(partner, draft(), ACTOR);
    await w.campaigns.archive(partner, made.id, ACTOR);
    await expect(w.campaigns.update(partner, made.id, draft({ name: 'Again' }), ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.campaign.archived' });
  });
});

describe('CampaignService.saveSpend', () => {
  it('makes the campaign daily with exactly the saved days and moves its start to hold them', async () => {
    w.rates.set('TON', '2026-12-05', '5.4');
    const made = await w.campaigns.create(partner, draft(), ACTOR);
    const saved = await w.campaigns.saveSpend(
      partner,
      made.id,
      [
        { day: '2026-12-08', currency: 'TON', amountMinor: 12_500_000_000n, impressions: 1000, clicks: 40 },
        { day: '2026-12-11', currency: 'USD', amountMinor: 700n },
      ],
      ACTOR,
    );
    expect([saved.startsOn, saved.endsOn, saved.spendSplit]).toEqual(['2026-12-08', '2026-12-12', 'daily']);
    expect((await w.campaigns.spendDays(made.id)).map((d) => [d.day, d.usdMinor, d.rateDay, d.clicks])).toEqual([
      ['2026-12-08', 6750, '2026-12-05', 40],
      ['2026-12-11', 700, '2026-12-11', null],
    ]);
  });

  it('refuses a future day and keeps the stored days', async () => {
    const made = await w.campaigns.create(partner, draft(), ACTOR);
    await expect(w.campaigns.saveSpend(partner, made.id, [{ day: '2026-12-15', currency: 'USD', amountMinor: 1n }], ACTOR)).rejects.toMatchObject({ code: 'partners.campaign.days' });
    expect(await w.db.select({ day: campaignSpendDays.day }).from(campaignSpendDays)).toHaveLength(3);
  });

  it('refuses an imported campaign, whose network feeds the spend', async () => {
    const made = await w.campaigns.createImported(partner, { name: 'Meta run', network: 'meta', externalId: 'c-1', startsOn: '2026-12-10', endsOn: null, ads: [] }, ACTOR);
    await expect(w.campaigns.saveSpend(partner, made.id, [{ day: '2026-12-11', currency: 'USD', amountMinor: 1n }], ACTOR)).rejects.toMatchObject({ status: 409, code: 'partners.campaign.imported' });
  });
});

describe('CampaignService.preview', () => {
  it('converts the days, places each against the campaign and writes nothing', async () => {
    w.rates.set('EUR', '2026-12-09', '1.1');
    const out = await w.campaigns.preview(
      [
        { day: '2026-12-08', currency: 'EUR', amountMinor: 100n },
        { day: '2026-12-10', currency: 'EUR', amountMinor: 100n },
        { day: '2026-12-20', currency: 'EUR', amountMinor: 100n },
      ],
      { startsOn: '2026-12-09', endsOn: '2026-12-12' },
    );
    expect(out.map((d) => [d.state, d.usdMinor])).toEqual([
      ['before', null],
      ['inside', 110],
      ['future', 110],
    ]);
    expect(await w.db.select().from(campaignSpendDays)).toEqual([]);
  });
});

describe('CampaignService over the dated rates of payments', () => {
  const eur = (day: string, amountMinor: bigint) => ({ day, currency: 'EUR', amountMinor });

  it('backfills the past days that the hourly refresh did not store before a preview', async () => {
    const f = await fxCampaignWorld();
    // The source holds 0.80 EUR per USD on Dec 10 and 0.90 on Dec 11; the refresh stores Dec 14 only.
    f.source.set('EUR', '0.80', '2026-12-10');
    f.source.set('EUR', '0.90', '2026-12-11');
    f.source.set('EUR', '1.00', '2026-12-14');
    await f.fx.refresh();
    const days = await f.campaigns.preview([eur('2026-12-10', 1000n), eur('2026-12-11', 900n)], { startsOn: '2026-12-10', endsOn: '2026-12-11' });
    expect(days.map((d) => [d.day, d.rateDay, d.usdMinor])).toEqual([
      ['2026-12-10', '2026-12-10', 1250],
      ['2026-12-11', '2026-12-11', 1000],
    ]);
    expect(f.source.calls.at(-1)).toMatchObject({ op: 'history', currencies: ['EUR'], from: '2026-12-03', to: '2026-12-11' });
  });

  it('saves a weekend day at the rate of the Friday before it after the backfill', async () => {
    const f = await fxCampaignWorld();
    const p = await insertPartner(f.db);
    const l = await insertLink(f.db, p);
    f.source.set('EUR', '0.80', '2026-12-11');
    const made = await f.campaigns.create(p, { name: 'Weekend', linkIds: [l], startsOn: '2026-12-12', endsOn: '2026-12-13', currency: 'EUR', split: 'daily', days: [eur('2026-12-12', 800n), eur('2026-12-13', 400n)] }, ACTOR);
    const rows = await f.db.select({ day: campaignSpendDays.day, rateDay: campaignSpendDays.rateDay, usdMinor: campaignSpendDays.usdMinor }).from(campaignSpendDays).where(eq(campaignSpendDays.campaignId, made.id));
    expect(rows.sort((a, b) => a.day.localeCompare(b.day))).toEqual([
      { day: '2026-12-12', rateDay: '2026-12-11', usdMinor: 1000 },
      { day: '2026-12-13', rateDay: '2026-12-11', usdMinor: 500 },
    ]);
  });

  it('refuses a day with no rate on it or before it after the backfill, never 1:1', async () => {
    const f = await fxCampaignWorld();
    const p = await insertPartner(f.db);
    const l = await insertLink(f.db, p);
    f.source.set('EUR', '0.80', '2026-12-12');
    const write = f.campaigns.create(p, { name: 'Early', linkIds: [l], startsOn: '2026-12-11', endsOn: '2026-12-12', currency: 'EUR', split: 'daily', days: [eur('2026-12-11', 800n), eur('2026-12-12', 800n)] }, ACTOR);
    await expect(write).rejects.toMatchObject({ code: 'partners.campaign.no_rate', context: { days: ['2026-12-11'] } });
  });
});
