// The search console side of audience: the import of job `audience.search-console` and the
// cached figures of the two cards.
import type { Db } from '@launchwrighthq/db';
import type { Clock } from '@launchwrighthq/kernel';
import type { AudienceConfig } from '../config.mts';
import type { AnswerCache } from './answer-cache.mts';
import { type SeoPagesAnswer, type SeoQueriesAnswer, type SeoQuery, type SeoRange, seoPages, seoQueries } from './seo-figures.mts';
import type { SeoImport, SeoImportOptions, SeoImportReport } from './seo-import.mts';
import { tenantKey } from './tenant-scope.mts';

export interface SeoDeps {
  db: Db;
  answers: AnswerCache;
  config: AudienceConfig;
  clock: Clock;
  importer: SeoImport;
}

/** A card request: the range, the engine (`all` for every engine), the tenants and the page. */
export interface SeoRequest {
  range: SeoRange;
  engine: string;
  tenants: readonly string[] | null;
  page: number;
  pageSize: number;
}

/** The engines and the paging that every card answer repeats. */
export interface SeoView {
  range: SeoRange;
  engine: string;
  /** The engines configured for the tenants of the request, for the engine select. */
  engines: string[];
  page: number;
  pageSize: number;
}

/** The search console figures and import (token `SEO`). */
export class SeoService {
  constructor(readonly deps: SeoDeps) {}

  queries(r: SeoRequest): Promise<SeoQueriesAnswer & SeoView> {
    return this.cached('seo-queries', r, async () => ({ ...this.view(r), ...(await seoQueries(this.deps.db, this.query(r))) }));
  }

  pages(r: SeoRequest): Promise<SeoPagesAnswer & SeoView> {
    return this.cached('seo-pages', r, async () => ({ ...this.view(r), ...(await seoPages(this.deps.db, this.query(r), this.deps.config.pageEntity)) }));
  }

  /** Reads the window of `opts.days` from each configured site and engine and upserts the rows. */
  import(opts: SeoImportOptions): Promise<SeoImportReport> {
    return this.deps.importer.run(opts);
  }

  private query(r: SeoRequest): SeoQuery {
    return { range: r.range, engine: r.engine, tenantIds: r.tenants, now: this.deps.clock.date(), page: r.page, pageSize: r.pageSize };
  }

  private view(r: SeoRequest): SeoView {
    const sites = this.deps.config.searchConsole.sites.filter((s) => r.tenants === null || r.tenants.includes(s.tenantId));
    const engines = [...new Set(sites.flatMap((s) => Object.keys(s.engines)))].sort();
    return { range: r.range, engine: r.engine, engines, page: r.page, pageSize: r.pageSize };
  }

  private cached<T>(route: string, r: SeoRequest, compute: () => Promise<T>): Promise<T> {
    const query = `engine=${r.engine}&page=${r.page}&pageSize=${r.pageSize}&range=${r.range}`;
    return this.deps.answers.get(`audience:${route}:${tenantKey(r.tenants)}:${query}`, compute);
  }
}
