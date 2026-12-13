// The search console import: for each configured site and engine, the rows of a recent window,
// upserted into `audience.seo_queries` and `audience.seo_pages`. An upsert writes a row only when
// a figure changed, so a second run of the same window changes no row.
import { anyChanged, type Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { type SQL, sql } from 'drizzle-orm';
import type { AudienceConfig } from '../config.mts';
import { SEARCH_CONSOLE_AREA, type SearchConsoleReport, type SearchConsoleRow } from '../drivers/search-console/contract.mts';
import { audienceSeoPages, audienceSeoQueries } from '../schema.mts';
import type { SearchConsoleManager } from './seo-drivers.mts';
import { lastDays } from './seo-window.mts';

/** Rows per insert, under the 65 535 bound parameters of Postgres at 6 a row. */
const CHUNK = 1_000;

export type SearchConsoleSites = AudienceConfig['searchConsole']['sites'];

export interface SeoImportDeps {
  db: Db;
  consoles: SearchConsoleManager;
  sites: SearchConsoleSites;
  /** The value of a secret reference, or undefined when the store has none. */
  secret: (ref: string) => Promise<string | undefined>;
  clock: Clock;
}

/** One site and engine that failed. The code and the message name no credential. */
export interface SeoImportFailure {
  tenantId: string;
  engine: string;
  code: string;
  message: string;
}

export interface SeoImportReport {
  /** The site and engine pairs read. */
  read: number;
  /** The rows the engines gave, after one row per key and day. */
  rows: number;
  /** The rows inserted or changed. */
  changed: number;
  failed: SeoImportFailure[];
}

export interface SeoImportOptions {
  /** The days back from today, today included. Each engine reads its `maxDays` at most. */
  days: number;
  tenantId?: string;
  engine?: string;
}

/** One row per key and day, the one with the most impressions: one upsert cannot touch a row twice. */
export function oneRowPerKey(rows: readonly SearchConsoleRow[]): SearchConsoleRow[] {
  const best = new Map<string, SearchConsoleRow>();
  for (const r of rows) {
    const id = `${r.day}\u0000${r.key}`;
    const held = best.get(id);
    if (held === undefined || r.impressions > held.impressions) best.set(id, r);
  }
  return [...best.values()];
}

const q = audienceSeoQueries;
const p = audienceSeoPages;

/** The `set` of an upsert: the figures of the new row. */
function setOf(t: typeof q | typeof p): { clicks: SQL; impressions: SQL; positionSum: SQL } {
  const excluded = (c: { name: string }): SQL => sql`excluded.${sql.identifier(c.name)}`;
  return { clicks: excluded(t.clicks), impressions: excluded(t.impressions), positionSum: excluded(t.positionSum) };
}

/**
 * Upserts the rows of one report of one tenant and engine. `position_sum` is position times
 * impressions, so a range read weights the mean position by impressions. Gives the rows written.
 */
export async function upsertSeoRows(report: SearchConsoleReport, rows: readonly SearchConsoleRow[], to: { tenantId: string; engine: string }, opts: { tx: Db }): Promise<number> {
  const counts = (r: SearchConsoleRow) => ({
    tenantId: to.tenantId,
    engine: to.engine,
    day: r.day,
    clicks: Math.round(r.clicks),
    impressions: Math.round(r.impressions),
    positionSum: r.position * r.impressions,
  });
  let changed = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const written =
      report === 'queries'
        ? await opts.tx
            .insert(audienceSeoQueries)
            .values(chunk.map((r) => ({ ...counts(r), query: r.key })))
            .onConflictDoUpdate({ target: [q.tenantId, q.engine, q.day, q.query], set: setOf(q), setWhere: anyChanged(q.clicks, q.impressions, q.positionSum) })
            .returning({ id: q.id })
        : await opts.tx
            .insert(audienceSeoPages)
            .values(chunk.map((r) => ({ ...counts(r), url: r.key })))
            .onConflictDoUpdate({ target: [p.tenantId, p.engine, p.day, p.url], set: setOf(p), setWhere: anyChanged(p.clicks, p.impressions, p.positionSum) })
            .returning({ id: p.id });
    changed += written.length;
  }
  return changed;
}

/** The import of job `audience.search-console` and of `lw audience seo backfill`. */
export class SeoImport {
  constructor(readonly deps: SeoImportDeps) {}

  async run(opts: SeoImportOptions): Promise<SeoImportReport> {
    const report: SeoImportReport = { read: 0, rows: 0, changed: 0, failed: [] };
    for (const site of this.deps.sites) {
      if (opts.tenantId !== undefined && site.tenantId !== opts.tenantId) continue;
      for (const [engine, entry] of Object.entries(site.engines)) {
        if (opts.engine !== undefined && engine !== opts.engine) continue;
        try {
          const counts = await this.importOne({ tenantId: site.tenantId, engine, address: entry.address ?? site.address, secret: entry.secret }, opts.days);
          report.read += 1;
          report.rows += counts.rows;
          report.changed += counts.changed;
        } catch (err) {
          // One engine's failure is reported, and the other sites still import.
          if (!(err instanceof LaunchwrightError)) throw err;
          report.failed.push({ tenantId: site.tenantId, engine, code: err.code, message: err.message });
        }
      }
    }
    return report;
  }

  private async importOne(site: { tenantId: string; engine: string; address: string; secret: string }, days: number): Promise<{ rows: number; changed: number }> {
    const driver = this.deps.consoles.driver(site.engine);
    const credential = await this.deps.secret(site.secret);
    if (credential === undefined || credential === '') {
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.secret`, `The secret store has no value for ${site.secret}, the ${site.engine} credential of tenant ${site.tenantId}.`, {
        context: { tenantId: site.tenantId, engine: site.engine, secret: site.secret },
      });
    }
    const window = lastDays(this.deps.clock.date(), Math.min(days, driver.maxDays));
    const reports = (['queries', 'pages'] as const).filter((r) => driver.supports(r));
    const read = await Promise.all(reports.map(async (r) => ({ report: r, rows: oneRowPerKey(await driver.read(r, { address: site.address, credential }, window)) })));
    const changed = await this.deps.db.transaction(async (tx) => {
      let n = 0;
      for (const { report, rows } of read) n += await upsertSeoRows(report, rows, site, { tx });
      return n;
    });
    return { rows: read.reduce((n, r) => n + r.rows.length, 0), changed };
  }
}
