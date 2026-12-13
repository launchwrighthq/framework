// The figures of the two search console cards: the top queries with the anonymized clicks, and
// the top pages, or the top entities when the product sets `audience.pageEntity`.
import { type Db, pageWindow } from '@launchwrighthq/db';
import { and, countDistinct, desc, eq, gte, type SQL, sum } from 'drizzle-orm';
import type { PageResolver } from '../config.mts';
import { audienceSeoPages, audienceSeoQueries } from '../schema.mts';
import { rangeWindow } from './ranges.mts';
import { utcDay } from './seo-window.mts';
import { inTenants } from './tenant-scope.mts';

export const SEO_RANGES = ['7d', '30d', 'all'] as const;
export type SeoRange = (typeof SEO_RANGES)[number];

/** The largest page size of the cards. */
export const SEO_PAGE_MAX = 100;

export interface SeoQuery {
  range: SeoRange;
  /** A driver name, or `all` for every engine. */
  engine: string;
  tenantIds: readonly string[] | null;
  now: Date;
  page: number;
  pageSize: number;
}

/** The figures of one row. `position` is the mean position weighted by impressions; 0 without impressions. */
export interface SeoFigures {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SeoQueryRow extends SeoFigures {
  query: string;
}

export interface SeoQueriesAnswer {
  rows: SeoQueryRow[];
  /** The number of distinct queries. */
  total: number;
  /** The clicks of every query row. */
  rowClicks: number;
  /** The largest of the query total, the page total and the row sum. */
  totalClicks: number;
  /** `totalClicks - rowClicks`: clicks that the engine counts but leaves out of its query rows. */
  anonymizedClicks: number;
}

export interface SeoPageRow extends SeoFigures {
  /** The page address, or the entity id. */
  key: string;
  /** The entity title, or null for a page row. */
  title: string | null;
  /** Where the row links: the page address, or the product page of the entity. */
  href: string | null;
}

export interface SeoPagesAnswer {
  /** `page` rows, or `entity` rows grouped by `audience.pageEntity`. */
  group: 'page' | 'entity';
  /** The label of the entity, such as `Series`; null for page rows. */
  label: string | null;
  rows: SeoPageRow[];
  total: number;
  /** With entity rows: the clicks of pages that have no entity. */
  otherClicks: number;
}

type SeoTable = typeof audienceSeoQueries | typeof audienceSeoPages;

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** The filter of the range, the engine and the tenants. */
function filterOf(t: SeoTable, q: SeoQuery): SQL | undefined {
  const from = q.range === 'all' ? null : utcDay(rangeWindow(q.range, q.now).from);
  return and(from === null ? undefined : gte(t.day, from), q.engine === 'all' ? undefined : eq(t.engine, q.engine), q.tenantIds === null ? undefined : inTenants(t.tenantId, q.tenantIds));
}

function figuresOf(t: SeoTable) {
  return { clicks: sum(t.clicks), impressions: sum(t.impressions), positionSum: sum(t.positionSum) };
}

function figures(r: { clicks: unknown; impressions: unknown; positionSum: unknown }): SeoFigures {
  const clicks = num(r.clicks);
  const impressions = num(r.impressions);
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position: impressions > 0 ? num(r.positionSum) / impressions : 0 };
}

async function clicksOf(db: Db, t: SeoTable, where: SQL | undefined): Promise<number> {
  const [row] = await db.select({ clicks: sum(t.clicks) }).from(t).where(where);
  return num(row?.clicks);
}

/** The top queries by clicks, one page of them, with the clicks totals. */
export async function seoQueries(db: Db, q: SeoQuery): Promise<SeoQueriesAnswer> {
  const t = audienceSeoQueries;
  const where = filterOf(t, q);
  const f = figuresOf(t);
  const { limit, offset } = pageWindow(q, { max: SEO_PAGE_MAX });
  const [grouped, [count], queryClicks, pageClicks] = await Promise.all([
    db.select({ query: t.query, ...f }).from(t).where(where).groupBy(t.query).orderBy(desc(f.clicks), t.query).limit(limit).offset(offset),
    db.select({ n: countDistinct(t.query) }).from(t).where(where),
    clicksOf(db, t, where),
    clicksOf(db, audienceSeoPages, filterOf(audienceSeoPages, q)),
  ]);
  const totalClicks = Math.max(queryClicks, pageClicks);
  return {
    rows: grouped.map((r) => ({ query: r.query, ...figures(r) })),
    total: num(count?.n),
    rowClicks: queryClicks,
    totalClicks,
    anonymizedClicks: totalClicks - queryClicks,
  };
}

/** The top pages by clicks, or the top entities of `entity`, one page of them. */
export async function seoPages(db: Db, q: SeoQuery, entity: { label: string; resolve: PageResolver } | null): Promise<SeoPagesAnswer> {
  const t = audienceSeoPages;
  const where = filterOf(t, q);
  const f = figuresOf(t);
  const { limit, offset } = pageWindow(q, { max: SEO_PAGE_MAX });
  if (entity === null) {
    const [grouped, [count]] = await Promise.all([
      db.select({ url: t.url, ...f }).from(t).where(where).groupBy(t.url).orderBy(desc(f.clicks), t.url).limit(limit).offset(offset),
      db.select({ n: countDistinct(t.url) }).from(t).where(where),
    ]);
    return { group: 'page', label: null, rows: grouped.map((r) => ({ key: r.url, title: null, href: r.url, ...figures(r) })), total: num(count?.n), otherClicks: 0 };
  }
  const byUrl = await db.select({ url: t.url, ...f }).from(t).where(where).groupBy(t.url);
  const entities = new Map<string, { title: string; href: string | null; clicks: number; impressions: number; positionSum: number }>();
  let otherClicks = 0;
  for (const r of byUrl) {
    const e = entity.resolve(r.url);
    if (e === null) {
      otherClicks += num(r.clicks);
      continue;
    }
    const held = entities.get(e.id) ?? { title: e.title, href: e.href ?? null, clicks: 0, impressions: 0, positionSum: 0 };
    held.clicks += num(r.clicks);
    held.impressions += num(r.impressions);
    held.positionSum += num(r.positionSum);
    entities.set(e.id, held);
  }
  const ranked = [...entities.entries()].sort(([a, x], [b, y]) => y.clicks - x.clicks || (a < b ? -1 : a > b ? 1 : 0));
  return {
    group: 'entity',
    label: entity.label,
    rows: ranked.slice(offset, offset + limit).map(([id, e]) => ({ key: id, title: e.title, href: e.href, ...figures(e) })),
    total: ranked.length,
    otherClicks,
  };
}
