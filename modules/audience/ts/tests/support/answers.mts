// Fixture answers of the audience console endpoints, shaped by the response schemas, for the DOM
// tests of the Audience page.
import type { AcquisitionView, DevicesView, GeoView, LanguagesView, ReachView, SeoPagesView, SeoQueriesView } from '../../src/console/services/wire.mts';

export const TENANT = '0190f0f0-0000-7000-8000-000000000001';
export const OTHER_TENANT = '0190f0f0-0000-7000-8000-000000000002';
const AT = '2026-12-12T10:00:00.000Z';

/** Rows with their share of the sum, largest first. */
export function figureRows(values: ReadonlyArray<readonly [string, number]>): GeoView['rows'] {
  const total = values.reduce((n, [, v]) => n + v, 0);
  return values.map(([key, value]) => ({ key, value, share: total === 0 ? 0 : value / total }));
}

/** Ten countries: the Geo card shows 8 and folds 2 into Others. */
export const GEO_NEW: GeoView = {
  metric: 'new',
  currency: null,
  currencies: [],
  total: 550,
  rows: figureRows([
    ['US', 100],
    ['IN', 90],
    ['BR', 80],
    ['DE', 70],
    ['GB', 60],
    ['ID', 50],
    ['PH', 40],
    ['FR', 30],
    ['JP', 20],
    ['IT', 10],
  ]),
};

export const GEO_REVENUE: GeoView = { metric: 'revenue', currency: 'USD', currencies: ['USD'], total: 123456, rows: figureRows([['US', 123456]]) };

/** Seven engines over two days: the card shows 5 and folds 2 into "Other search engines". */
export function acquisition(by: AcquisitionView['by'], mode: AcquisitionView['mode']): AcquisitionView {
  const values: ReadonlyArray<readonly [string, number]> =
    mode === 'new'
      ? [
          ['google', 40],
          ['bing', 20],
          ['duckduckgo', 15],
          ['brave', 10],
          ['yahoo', 8],
          ['ecosia', 4],
          ['qwant', 3],
        ]
      : [['google', 7]];
  const rows = figureRows(values);
  return {
    by,
    mode,
    grain: 'day',
    from: '2026-12-11T00:00:00.000Z',
    to: '2026-12-13T00:00:00.000Z',
    total: rows.reduce((n, r) => n + r.value, 0),
    rows,
    buckets: [
      { at: '2026-12-11T00:00:00.000Z', values: Object.fromEntries(values.map(([k, v]) => [k, Math.floor(v / 2)])) },
      { at: '2026-12-12T00:00:00.000Z', values: Object.fromEntries(values.map(([k, v]) => [k, Math.ceil(v / 2)])) },
    ],
  };
}

export const DEVICES: DevicesView = {
  computedAt: AT,
  groups: [
    { group: 'telegram', total: 60, rows: [{ os: 'ios', users: 20 }, { os: 'android', users: 40 }, { os: 'desktop', users: 0 }, { os: 'web', users: 0 }, { os: 'other', users: 0 }] },
    { group: 'pwa', total: 10, rows: [{ os: 'ios', users: 10 }, { os: 'android', users: 0 }, { os: 'desktop', users: 0 }, { os: 'other', users: 0 }] },
    { group: 'web', total: 30, rows: [{ os: 'desktop', users: 30 }, { os: 'android', users: 0 }, { os: 'ios', users: 0 }, { os: 'other', users: 0 }] },
  ],
};

export const REACH: ReachView = {
  computedAt: AT,
  channels: { telegram: 48, webpush: 2, email: 24, 'all-off': 1 },
  telegram: { started: 18, allowed: 30, none: 32 },
  prompt: { asked: 4173, granted: 2350, denied: 1823 },
};

export const LANGUAGES: LanguagesView = {
  computedAt: AT,
  columns: [
    {
      key: 'interface',
      label: 'Interface',
      total: 100,
      chosenBy: 100,
      rows: figureRows([
        ['en-US', 50],
        ['es-MX', 20],
        ['pt-BR', 10],
        ['de-DE', 8],
        ['fr-FR', 7],
        ['it-IT', 5],
      ]),
    },
    { key: 'podcast', label: 'Podcast language', total: 100, chosenBy: 30, rows: figureRows([['en-US', 30]]) },
  ],
};

/** A query row with the CTR that the server gives: clicks over impressions. */
const queryRow = (query: string, clicks: number, impressions: number, position: number): SeoQueriesView['rows'][number] => ({ query, clicks, impressions, ctr: clicks / impressions, position });

export function seoQueries(engine: string | null): SeoQueriesView {
  const rows = engine === 'bing' ? [queryRow('podcasts offline', 78, 126, 2)] : [queryRow('podcasts app', 767, 994, 1.8)];
  return { range: '30d', engine: engine ?? 'all', engines: ['google', 'bing', 'yandex'], page: 1, pageSize: 10, total: 46, rows, rowClicks: 1798, totalClicks: 1900, anonymizedClicks: 102 };
}

export const SEO_PAGES: SeoPagesView = {
  range: '30d',
  engine: 'all',
  engines: ['google', 'bing'],
  page: 1,
  pageSize: 10,
  total: 1,
  group: 'entity',
  label: 'Series',
  rows: [{ key: 'series-7', title: 'Midnight Files', href: '/series/7', clicks: 560, impressions: 2447, ctr: 560 / 2447, position: 2.7 }],
  otherClicks: 0,
};
