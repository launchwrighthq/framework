import { HttpError, type RequestContext, type RouteEntry, type RouteTable } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { SeoConfig } from '../config.mts';
import type { SeoTenantHook, TenantSeo } from '../tokens.mts';
import { findRoute, type LinkTag, type LocaleSet, linkTags } from './head.mts';
import { type MetaTag, type OgImageSource, type OgRegistry, ogTags } from './og.mts';
import { type MetaMessages, type PageMeta, pageMeta, SEO_NAMESPACE } from './meta.mts';
import { renderRobots } from './robots.mts';
import {
  collectUrls,
  latestLastmod,
  parseSitemapFileName,
  type SitemapFile,
  type SitemapRegistry,
  type SitemapUrl,
  sitemapFileName,
  sitemapIndexXml,
  urlsetXml,
} from './sitemap.mts';

export interface SeoService {
  readonly locales: LocaleSet;
  /**
   * The canonical link, plus one hreflang alternate per supported locale and `x-default` for a page
   * in a `locales: 'prefix'` group. A string `route` is looked up in `routeTable`, else in
   * `SEO_ROUTE_TABLES`. The origin is config `seo.baseUrl`, else the origin of `url`.
   */
  headTags(input: { route: RouteEntry | string; locale: string; url: URL | string; routeTable?: RouteTable | readonly RouteTable[] }): LinkTag[];
  /**
   * The og:image and Twitter card tags of a page: the og option of its route (a `pages()` entry,
   * the route id, then its groups) with the page data. An empty list when the route has no option.
   * The URL is the immutable hashed URL of `renderer.url()`. A path URL gets config `seo.baseUrl`,
   * else the origin of `url`. Errors: `seo.route.unknown`, `seo.og.renderer`, `seo.og.origin`,
   * and the renderer errors, for example `renderer.props.invalid`.
   */
  ogTags(input: { route: RouteEntry | string; locale: string; data: unknown; url?: URL | string; routeTable?: RouteTable | readonly RouteTable[] }): Promise<MetaTag[]>;
  /**
   * The title, description and robots of a page from the i18n namespace `seo`
   * (`seo.<route id or page>.title` and `.description`), with `values` such as `{ brand }`. It
   * loads the namespace first. Errors: `seo.route.unknown`, `seo.meta.messages` without the i18n
   * MESSAGES binding.
   */
  pageMeta(input: { route: RouteEntry | string; locale: string; values?: Record<string, unknown>; routeTable?: RouteTable | readonly RouteTable[] }): Promise<PageMeta>;
  /** The public origin of a request: the tenant hook, then config `seo.baseUrl`, then the request URL. */
  origin(ctx: RequestContext): Promise<string>;
  /** Every URL of the sitemap of one locale, before paging. */
  sitemapUrls(origin: string, locale: string): Promise<SitemapUrl[]>;
  /** `GET /sitemap.xml`: one entry per file of each locale. */
  sitemapIndex(ctx: RequestContext): Promise<Response>;
  /** `GET /sitemap-<segment>.xml` and `/sitemap-<segment>-<page>.xml`. An unknown file gives 404. */
  sitemapFile(ctx: RequestContext, file: string): Promise<Response>;
  /** `GET /robots.txt`: the policy of the tenant or of config, then the sitemap index URL. */
  robots(ctx: RequestContext): Promise<Response>;
}

export interface SeoDeps {
  config: SeoConfig;
  locales: LocaleSet;
  /** Read on each call, so the project can bind its tables after boot. */
  tables: () => readonly RouteTable[];
  sitemaps: SitemapRegistry;
  tenant: () => SeoTenantHook | undefined;
  /** The og options of the route groups and routes. */
  og?: OgRegistry;
  /** The source of og:image URLs (`SEO_OG_IMAGES`), when the project binds one. */
  ogSource?: () => OgImageSource | undefined;
  /** The i18n catalogs (`MESSAGES`) of the page meta. */
  messages?: () => (MetaMessages & { loadNamespace(locale: string, namespace: string): Promise<void> }) | undefined;
}

/** An origin such as `https://example.com`. Throws `seo.origin.invalid` for anything else. */
function checkOrigin(value: string, where: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch (cause) {
    throw new LaunchwrightError('seo.origin.invalid', `The origin "${value}" from ${where} is not a URL`, { cause, context: { where } });
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== value) {
    throw new LaunchwrightError('seo.origin.invalid', `The origin "${value}" from ${where} must be an http or https origin without a path or a trailing slash`, {
      context: { where },
    });
  }
  return value;
}

/** The path that the matched seo route is mounted under, so a moved prefix stays in the URLs. */
function basePrefix(ctx: RequestContext): string {
  return ctx.route?.basePrefix ?? '';
}

export function createSeoService(deps: SeoDeps): SeoService {
  const { config, locales } = deps;
  const exclude = new Set(config.sitemap.exclude);
  const max = config.sitemap.maxUrls;

  const tenantOf = async (ctx: RequestContext): Promise<TenantSeo | undefined> => {
    const hook = deps.tenant();
    return hook === undefined ? undefined : await hook(ctx);
  };
  const originOf = (tenant: TenantSeo | undefined, ctx: RequestContext): string => {
    if (tenant?.origin !== undefined) return checkOrigin(tenant.origin, 'the tenant hook');
    return config.baseUrl ?? ctx.url.origin;
  };
  const sitemapUrls = (origin: string, locale: string): Promise<SitemapUrl[]> =>
    collectUrls({ origin, locale, locales, tables: deps.tables(), registry: deps.sitemaps, exclude });
  const xml = (body: string): Response =>
    new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': config.sitemap.cache } });

  return {
    locales,
    headTags(input) {
      return linkTags(
        { ...input, routeTable: input.routeTable ?? deps.tables(), ...(config.baseUrl !== undefined ? { origin: config.baseUrl } : {}) },
        locales,
      );
    },
    async ogTags(input) {
      const route = findRoute(input.route, input.routeTable ?? deps.tables());
      const option = deps.og?.find(route);
      if (option === undefined) return [];
      const source = deps.ogSource?.();
      if (source === undefined) {
        throw new LaunchwrightError('seo.og.renderer', `Route ${route.id ?? route.path} has an og option, but SEO_OG_IMAGES is not bound. Add rendererProvider, or bind it: app.instance(SEO_OG_IMAGES, app.get(RENDERER)).`, {
          context: { route: route.id ?? route.path, template: option.template },
        });
      }
      const origin = config.baseUrl ?? (input.url === undefined ? undefined : new URL(input.url).origin);
      return ogTags({ option, data: input.data, locale: input.locale, origin, source });
    },
    async pageMeta(input) {
      const route = findRoute(input.route, input.routeTable ?? deps.tables());
      const messages = deps.messages?.();
      if (messages === undefined) {
        throw new LaunchwrightError('seo.meta.messages', 'The page meta needs the MESSAGES binding of the i18n module', { context: { route: route.id ?? route.path } });
      }
      await messages.loadNamespace(input.locale, SEO_NAMESPACE);
      return pageMeta(route, input.locale, messages, input.values);
    },
    async origin(ctx) {
      return originOf(await tenantOf(ctx), ctx);
    },
    sitemapUrls,
    async sitemapIndex(ctx) {
      const origin = originOf(await tenantOf(ctx), ctx);
      const files: SitemapFile[] = [];
      for (const locale of locales.supported) {
        const urls = await sitemapUrls(origin, locale);
        if (urls.length === 0) continue;
        const pages = Math.ceil(urls.length / max);
        for (let page = 1; page <= pages; page += 1) {
          const lastmod = latestLastmod(urls.slice((page - 1) * max, page * max));
          files.push({
            loc: `${origin}${basePrefix(ctx)}/${sitemapFileName(locales.segment(locale), page)}`,
            ...(lastmod !== undefined ? { lastmod } : {}),
          });
        }
      }
      return xml(sitemapIndexXml(files));
    },
    async sitemapFile(ctx, file) {
      const found = parseSitemapFileName(file, locales);
      if (found === undefined) throw new HttpError(404, 'seo.sitemap.not_found', `No sitemap is named ${file}`);
      const origin = originOf(await tenantOf(ctx), ctx);
      const urls = await sitemapUrls(origin, found.locale);
      const slice = urls.slice((found.page - 1) * max, found.page * max);
      if (slice.length === 0 && found.page > 1) throw new HttpError(404, 'seo.sitemap.not_found', `No sitemap is named ${file}`);
      return xml(urlsetXml(slice));
    },
    async robots(ctx) {
      const tenant = await tenantOf(ctx);
      const origin = originOf(tenant, ctx);
      const policy = tenant?.robots ?? { rules: config.robots.rules, extra: config.robots.extra };
      const text = renderRobots(policy, [`${origin}${basePrefix(ctx)}/sitemap.xml`]);
      return new Response(text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': config.robots.cache } });
    },
  };
}
