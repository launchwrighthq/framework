// The answers of the campaign routes for the DOM tests: two campaigns of a sample product
// (`podcasts`), one running in EUR with a budget and one ended with no lead, and one campaign page.
import type { CampaignPageView } from '../../../src/http/campaign-page.mts';
import type { CampaignWire, FiguresView } from '../../../src/http/campaigns-schema.mts';
import { makeLink } from './partner-pages.mts';

export const CAMPAIGN_ID = '0190f0f0-0000-7000-8000-00000000d001';
export const ENDED_ID = '0190f0f0-0000-7000-8000-00000000d002';
export const LINK_2 = makeLink({ id: '0190f0f0-0000-7000-8000-00000000a002', code: 5, name: 'Instagram bio', tags: [] });

export function makeFigures(overrides: Partial<FiguresView> = {}): FiguresView {
  return {
    spendMinor: 186000,
    leads: 412,
    paying: 58,
    cplMinor: 451,
    cacMinor: 3207,
    returnMinor: 210460,
    ltvMinor: 511,
    profitMinor: 24460,
    roiBp: 1315,
    roasBp: 11315,
    ...overrides,
  };
}

export function makeCampaign(overrides: Partial<CampaignWire> = {}): CampaignWire {
  return {
    id: CAMPAIGN_ID,
    name: 'Winter push',
    status: 'running',
    startsOn: '2026-11-20',
    endsOn: null,
    days: 25,
    source: 'manual',
    network: null,
    split: 'even',
    currency: 'EUR',
    amountMinor: '228300',
    spendDays: [],
    budgetMinor: 240000,
    spendMinor: 186000,
    links: [
      { id: makeLink().id, code: 1, name: 'YouTube description' },
      { id: LINK_2.id, code: 5, name: 'Instagram bio' },
    ],
    tags: [{ id: '0190f0f0-0000-7000-8000-00000000a102', name: 'q4' }],
    lastLeadOutside: null,
    createdAt: '2026-11-19T10:00:00.000Z',
    figures: makeFigures(),
    range: makeFigures(),
    prior: null,
    ...overrides,
  };
}

const NO_LEADS = makeFigures({ spendMinor: 12000, leads: 0, paying: 0, cplMinor: null, cacMinor: null, returnMinor: 0, ltvMinor: null, profitMinor: -12000, roiBp: -10000, roasBp: 0 });

export const ENDED = makeCampaign({
  id: ENDED_ID,
  name: 'Newsletter swap',
  status: 'ended',
  startsOn: '2026-12-02',
  endsOn: '2026-12-08',
  days: 7,
  currency: 'USD',
  amountMinor: '12000',
  budgetMinor: 12000,
  spendMinor: 12000,
  links: [{ id: LINK_2.id, code: 5, name: 'Instagram bio' }],
  tags: [],
  lastLeadOutside: '2026-11-28',
  createdAt: '2026-12-01T10:00:00.000Z',
  figures: NO_LEADS,
  range: NO_LEADS,
});

export const CAMPAIGN_LIST = {
  rows: [makeCampaign(), ENDED],
  totals: { range: makeFigures({ spendMinor: 198000, profitMinor: 12460 }), prior: null },
};

export function makeCampaignPage(overrides: Partial<CampaignPageView> = {}): CampaignPageView {
  return {
    campaign: makeCampaign(),
    cumulative: [
      { day: '2026-11-20', spendMinor: 6044, earnedMinor: 0 },
      { day: '2026-11-21', spendMinor: 12673, earnedMinor: 15000 },
    ],
    paybackDay: '2026-11-21',
    ltvByAge: [
      { age: 1, leads: 412, ltvMinor: 118 },
      { age: 7, leads: 300, ltvMinor: 381 },
    ],
    leadDays: [
      { day: '2026-11-20', spendMinor: 6044, leads: 9, paying: 3, cplMinor: 672, cacMinor: 2015, earnedMinor: 10194, ltvMinor: 1133 },
      { day: '2026-11-21', spendMinor: 6629, leads: 11, paying: 3, cplMinor: 603, cacMinor: 2210, earnedMinor: 11864, ltvMinor: 1079 },
    ],
    byLink: [
      { id: makeLink().id, code: 1, name: 'YouTube description', leads: 251, paying: 36, earnedMinor: 130210, ltvMinor: 519 },
      { id: LINK_2.id, code: 5, name: 'Instagram bio', leads: 161, paying: 22, earnedMinor: 80250, ltvMinor: 498 },
    ],
    network: null,
    funnels: [
      {
        name: 'link',
        label: 'Link',
        steps: [
          { key: 'clicked', label: 'Clicked', people: 6540, spendPerPersonMinor: 28 },
          { key: 'registered', label: 'Registered', people: 412, spendPerPersonMinor: 451 },
        ],
      },
    ],
    ...overrides,
  };
}

/** The answer of the spend preview for days in EUR at one rate: 1 EUR = 1.0512 USD. */
export function previewOf(days: ReadonlyArray<{ day: string; amountMinor: number | string; state?: 'inside' | 'before' | 'after' | 'future'; rateDay?: string }>, leads: unknown = null) {
  const rated = days.map((d) => ({
    day: d.day,
    state: d.state ?? 'inside',
    currency: 'EUR',
    amountMinor: String(d.amountMinor),
    usdMinor: Math.round(Number(d.amountMinor) * 1.0512),
    rate: '1.0512',
    rateQuoted: 'usd_per_unit',
    rateDay: d.rateDay ?? d.day,
  }));
  return { days: rated, usdTotalMinor: rated.reduce((n, d) => n + d.usdMinor, 0), noRate: [], leads };
}
