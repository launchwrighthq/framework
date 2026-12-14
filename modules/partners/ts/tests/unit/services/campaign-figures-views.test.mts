import { beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { type DayWindow, pageOf, priorDays, readCampaigns } from '../../../src/services/campaign-figures-views.mts';
import { ACTOR, type CampaignWorld, campaignWorld, insertClaim, insertEarned, insertLink, insertPaid, insertPartner } from '../../support/campaigns.mts';

const TODAY = '2026-12-14';
let w: CampaignWorld;
let link: string;
beforeEach(async () => {
  w = await campaignWorld();
});

async function seeded(partner: PartnerRow) {
  link = await insertLink(w.db, partner);
  // 30.00 over Dec 10 to Dec 12: 10.00 a day.
  const c = await w.campaigns.create(partner, { name: 'Winter', linkIds: [link], startsOn: '2026-12-10', endsOn: '2026-12-12', currency: 'USD', split: 'even', amountMinor: 3000n }, ACTOR);
  const a = await insertClaim(w.db, partner, { linkId: link, day: '2026-12-10' });
  const b = await insertClaim(w.db, partner, { linkId: link, day: '2026-12-12' });
  await insertPaid(w.db, partner, a, '2026-12-11', 4000, partner.currency);
  await insertEarned(w.db, partner, a, '2026-12-11', 2000, partner.currency);
  await insertEarned(w.db, partner, b, '2026-12-13', 2000, partner.currency);
  return { c, a, b };
}

const read = (partner: PartnerRow, rows: Parameters<typeof readCampaigns>[2], window: DayWindow | null) =>
  readCampaigns(w.db, partner, rows, { window, today: TODAY, rates: w.rates, tagsOf: (ids) => w.tags.ofRows('campaigns', ids) });

describe('readCampaigns', () => {
  it('gives the figures to date of the leads against the spend to date', async () => {
    const partner = await insertPartner(w.db);
    const { c } = await seeded(partner);
    const [view] = (await read(partner, [c], null)).views;
    expect(view).toMatchObject({ status: 'ended', days: 3, budgetMinor: 3000, spendMinor: 3000, links: [{ id: link, code: 1 }] });
    expect(view?.figures).toEqual({
      spendMinor: 3000,
      leads: 2,
      paying: 1,
      cplMinor: 1500,
      cacMinor: 3000,
      returnMinor: 4000,
      ltvMinor: 2000,
      profitMinor: 1000,
      roiBp: 3333,
      roasBp: 13333,
      our: { netMinor: 4000, netPerLeadMinor: 2000, roasBp: 13333 },
    });
  });

  it('counts in a range the leads claimed on its days against the spend on its days', async () => {
    const partner = await insertPartner(w.db);
    const { c } = await seeded(partner);
    const [view] = (await read(partner, [c], { from: '2026-12-11', to: '2026-12-14' })).views;
    expect([view?.range.leads, view?.range.spendMinor, view?.range.returnMinor]).toEqual([1, 2000, 2000]);
    expect([view?.prior?.leads, view?.prior?.spendMinor]).toEqual([1, 1000]);
  });

  it('converts the money of a EUR partner to USD at the rate of each day', async () => {
    const partner = await insertPartner(w.db, { currency: 'EUR' });
    w.rates.set('EUR', '2026-12-11', '1.5').set('EUR', '2026-12-13', '1.1');
    const { c } = await seeded(partner);
    const [view] = (await read(partner, [c], null)).views;
    // Dec 11: 20.00 EUR earned at 1.5; Dec 13: 20.00 EUR at 1.1.
    expect([view?.figures.returnMinor, view?.figures.our.netMinor]).toEqual([3000 + 2200, 6000]);
  });

  it('gives a daily campaign each stored day in its typed currency', async () => {
    const partner = await insertPartner(w.db);
    const { c } = await seeded(partner);
    w.rates.set('EUR', '2026-12-01', '1.1');
    await w.campaigns.saveSpend(
      partner,
      c.id,
      [
        { day: '2026-12-10', currency: 'EUR', amountMinor: 1250n },
        { day: '2026-12-11', currency: 'EUR', amountMinor: 900n },
      ],
      ACTOR,
    );
    const [view] = (await read(partner, [await w.campaigns.get(partner, c.id)], null)).views;
    expect([view?.source, view?.network, view?.spendDays]).toEqual([
      'manual',
      null,
      [
        { day: '2026-12-10', currency: 'EUR', amountMinor: '1250' },
        { day: '2026-12-11', currency: 'EUR', amountMinor: '900' },
      ],
    ]);
  });

  it('names the network of an imported campaign and keeps its source imported', async () => {
    const partner = await insertPartner(w.db);
    const c = await w.campaigns.createImported(partner, { name: 'Meta push', network: 'meta', externalId: 'cmp-1', startsOn: '2026-12-10', endsOn: null, ads: [] }, ACTOR);
    const [view] = (await read(partner, [c], null)).views;
    expect([view?.source, view?.network, view?.spendDays]).toEqual(['imported', 'meta', []]);
  });
});

describe('pageOf', () => {
  it('gives the payback day and the leads per lead day', async () => {
    const partner = await insertPartner(w.db);
    const { c } = await seeded(partner);
    const { data, money } = await read(partner, [c], null);
    const page = pageOf(data[0] as (typeof data)[number], money, TODAY);
    expect(page.paybackDay).toBe('2026-12-13');
    expect(page.leadDays.map((d) => [d.day, d.leads, d.spendMinor, d.cplMinor])).toEqual([
      ['2026-12-10', 1, 1000, 1000],
      ['2026-12-11', 0, 1000, null],
      ['2026-12-12', 1, 1000, 1000],
    ]);
  });
});

describe('priorDays', () => {
  it('gives the window of the same length that ends the day before', () => {
    expect(priorDays({ from: '2026-12-08', to: '2026-12-14' })).toEqual({ from: '2026-12-01', to: '2026-12-07' });
  });
});
