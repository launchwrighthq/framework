import type { RequestContext, RouteTable } from '@launchwrighthq/http';
import { token } from '@launchwrighthq/kernel';
import type { RobotsPolicy } from './config.mts';
import type { CrawlerRenderer } from './services/crawler.mts';
import type { OgImageSource, OgRegistry } from './services/og.mts';
import type { SeoService } from './services/seo.mts';
import type { SitemapRegistry } from './services/sitemap.mts';

/** The SEO service: head tags, sitemaps and robots.txt. */
export const SEO = token<SeoService>('seo');

/** The sitemap sources and lastmod providers. Modules register into it in `register()`. */
export const SITEMAPS = token<SitemapRegistry>('seo.sitemaps');

/**
 * The route tables that the sitemaps read: the same tables that go to `buildHonoApp`. The
 * provider binds an empty list; the project binds its tables.
 */
export const SEO_ROUTE_TABLES = token<readonly RouteTable[]>('seo.routeTables');

/** What one tenant changes. Each key is optional. */
export interface TenantSeo {
  /** The public origin of the tenant, for example `https://brand.example`. */
  origin?: string;
  /** The robots.txt policy of the tenant. It replaces config `seo.robots` (the cache header stays). */
  robots?: RobotsPolicy;
}

/** Gives the SEO settings of the tenant of a request. The `tenancy` module or the project binds it. */
export type SeoTenantHook = (ctx: RequestContext) => TenantSeo | undefined | Promise<TenantSeo | undefined>;
export const SEO_TENANT = token<SeoTenantHook>('seo.tenant');

/** The renderer of crawler pages. Nothing binds it by default. */
export const CRAWLER_RENDERER = token<CrawlerRenderer>('seo.crawlerRenderer');

/** The og:image options of route groups and routes: `app.get(SEO_OG).group('blog', { template, props })`. */
export const SEO_OG = token<OgRegistry>('seo.og');

/**
 * The source of og:image URLs: `RENDERER` of the `renderer` module. The seo boot binds it when the
 * `renderer` provider runs. seo loads renderer by a variable specifier, so a project without
 * renderer bundles none of its code.
 */
export const SEO_OG_IMAGES = token<OgImageSource>('seo.ogImages');
