// Sitemaps: one index and one sitemap per locale, built on request from the page
// routes and from the registered sources of dynamic pages. A file holds at most `maxUrls` URLs;
// more URLs go to more files of the same locale.
import type { RouteEntry, RouteTable } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { escapeXml } from './escape.mts';
import { alternatesFor, type LinkTag, type LocaleSet, localeUrl } from './head.mts';

export type Changefreq = 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
const CHANGEFREQ: readonly Changefreq[] = ['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never'];

/** One page that a source gives. */
export interface SitemapEntry {
  /** The path without the locale segment, for example `/articles/abc`. */
  path: string;
  /** A `Date` or a W3C date string such as `2026-11-11` or `2026-11-11T10:00:00Z`. */
  lastmod?: Date | string;
  changefreq?: Changefreq;
  /** 0 to 1. */
  priority?: number;
  /**
   * The locales that have this page, for the hreflang alternates. The default is every supported
   * locale. `false` gives no alternates.
   */
  alternates?: readonly string[] | false;
}

/** The dynamic pages of one kind, for example one entry per published article. */
export interface SitemapSource {
  readonly id: string;
  /**
   * `prefix` (the default): the entries of each locale go to the sitemap of that locale, under
   * `/<segment>`. `none`: the entries are called once, for the default locale, without a segment.
   */
  readonly locales?: 'prefix' | 'none';
  entries(locale: string): readonly SitemapEntry[] | Promise<readonly SitemapEntry[]>;
}

/** The `lastmod` of a static page route in a locale, or undefined when the provider does not know it. */
export type RouteLastmod = (route: RouteEntry, locale: string) => Date | string | undefined | Promise<Date | string | undefined>;

/** Declares a sitemap source. The id is lower case: letters, digits, dots and hyphens. */
export function defineSitemapSource(source: SitemapSource): SitemapSource {
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(source.id)) {
    throw new LaunchwrightError('seo.source.invalid', `Sitemap source id "${source.id}" must match [a-z0-9][a-z0-9.-]*`, { context: { id: source.id } });
  }
  if (typeof source.entries !== 'function') {
    throw new LaunchwrightError('seo.source.invalid', `Sitemap source "${source.id}" has no entries() function`, { context: { id: source.id } });
  }
  return source;
}

/** The sources and the lastmod providers of a project. Modules register into it in `register()`. */
export interface SitemapRegistry {
  /** Adds a source. A second source with the same id throws `seo.source.duplicate`. */
  register(source: SitemapSource): void;
  /** Adds a lastmod provider for static page routes. The first provider that knows a value wins. */
  routeLastmod(provider: RouteLastmod): void;
  sources(): readonly SitemapSource[];
  lastmodProviders(): readonly RouteLastmod[];
}

export function createSitemapRegistry(): SitemapRegistry {
  const sources = new Map<string, SitemapSource>();
  const lastmods: RouteLastmod[] = [];
  return {
    register(source) {
      defineSitemapSource(source);
      if (sources.has(source.id)) {
        throw new LaunchwrightError('seo.source.duplicate', `Two sitemap sources have the id "${source.id}"`, { context: { id: source.id } });
      }
      sources.set(source.id, source);
    },
    routeLastmod(provider) {
      lastmods.push(provider);
    },
    sources: () => [...sources.values()],
    lastmodProviders: () => [...lastmods],
  };
}

/** One `<url>` of a sitemap file. */
export interface SitemapUrl {
  loc: string;
  lastmod?: string;
  changefreq?: Changefreq;
  priority?: number;
  alternates: LinkTag[];
}

const W3C_DATE = /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?)?)?$/;

/** A lastmod as a W3C date string. Throws `seo.lastmod.invalid` for a bad value. */
export function formatLastmod(value: Date | string, where: string): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new LaunchwrightError('seo.lastmod.invalid', `The lastmod of ${where} is an invalid Date`, { context: { where } });
    return value.toISOString();
  }
  if (!W3C_DATE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new LaunchwrightError('seo.lastmod.invalid', `The lastmod "${value}" of ${where} is not a W3C date such as 2026-11-11 or 2026-11-11T10:00:00Z`, {
      context: { where, value },
    });
  }
  return value;
}

/** A page route that a sitemap lists: GET, no path parameter, no auth, no permission, not turned off. */
export function isListedPage(route: RouteEntry, exclude: ReadonlySet<string>): boolean {
  if (route.kind !== 'page' || route.method !== 'GET') return false;
  if (/[:*{]/.test(route.path)) return false;
  if (route.auth !== undefined || route.permission !== undefined) return false;
  if (route.meta?.['sitemap'] === false) return false;
  return !exclude.has(route.path) && (route.id === undefined || !exclude.has(route.id));
}

/**
 * A path with its characters percent-encoded once and its dot segments resolved. The query stays.
 * Throws `seo.path.invalid` for a path that does not start with one `/`.
 */
function normalPath(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new LaunchwrightError('seo.path.invalid', `Sitemap path "${path}" must start with one "/"`, { context: { path } });
  }
  const url = new URL(path, 'http://path.invalid');
  return `${url.pathname}${url.search}`;
}

/** The part of a prefixed path after the locale segment, without a trailing slash: `/` gives `''`. */
function rest(path: string): string {
  const q = path.indexOf('?');
  const [p, search] = q === -1 ? [path, ''] : [path.slice(0, q), path.slice(q)];
  return `${p.replace(/\/+$/, '')}${search}`;
}

function checkEntry(e: SitemapEntry, where: string): void {
  if (e.priority !== undefined && !(e.priority >= 0 && e.priority <= 1)) {
    throw new LaunchwrightError('seo.entry.invalid', `The priority of ${where} must be between 0 and 1`, { context: { where, priority: e.priority } });
  }
  if (e.changefreq !== undefined && !CHANGEFREQ.includes(e.changefreq)) {
    throw new LaunchwrightError('seo.entry.invalid', `The changefreq of ${where} must be one of ${CHANGEFREQ.join(', ')}`, { context: { where } });
  }
}

export interface CollectInput {
  origin: string;
  locale: string;
  locales: LocaleSet;
  tables: readonly RouteTable[];
  registry: SitemapRegistry;
  exclude: ReadonlySet<string>;
}

/**
 * Every URL of the sitemap of one locale: the static page routes, then the source entries. A page
 * outside a `locales: 'prefix'` group goes to the sitemap of the default locale only.
 */
export async function collectUrls(input: CollectInput): Promise<SitemapUrl[]> {
  const { origin, locale, locales, registry } = input;
  const isDefault = locale === locales.defaultLocale;
  const out: SitemapUrl[] = [];
  const seen = new Set<string>();
  const push = (url: SitemapUrl): void => {
    if (seen.has(url.loc)) return;
    seen.add(url.loc);
    out.push(url);
  };

  for (const route of input.tables.flatMap((t) => t.routes)) {
    if (!isListedPage(route, input.exclude)) continue;
    const prefixed = route.locales === 'prefix';
    if (!prefixed && !isDefault) continue;
    let lastmod: Date | string | undefined = route.meta?.['lastmod'] as Date | string | undefined;
    for (const provider of registry.lastmodProviders()) {
      if (lastmod !== undefined) break;
      lastmod = await provider(route, locale);
    }
    const where = `route ${route.id ?? route.path}`;
    const path = normalPath(route.path);
    push({
      loc: prefixed ? localeUrl(origin, locales, locale, rest(path)) : `${origin}${path}`,
      ...(lastmod !== undefined ? { lastmod: formatLastmod(lastmod, where) } : {}),
      alternates: prefixed ? alternatesFor(origin, locales, rest(path)) : [],
    });
  }

  for (const source of registry.sources()) {
    const prefixed = (source.locales ?? 'prefix') === 'prefix';
    if (!prefixed && !isDefault) continue;
    for (const e of await source.entries(locale)) {
      const where = `source ${source.id} entry ${e.path}`;
      checkEntry(e, where);
      const path = normalPath(e.path);
      const tail = rest(path);
      const list = e.alternates === false ? [] : (e.alternates ?? locales.supported);
      push({
        loc: prefixed ? localeUrl(origin, locales, locale, tail) : `${origin}${path}`,
        ...(e.lastmod !== undefined ? { lastmod: formatLastmod(e.lastmod, where) } : {}),
        ...(e.changefreq !== undefined ? { changefreq: e.changefreq } : {}),
        ...(e.priority !== undefined ? { priority: e.priority } : {}),
        alternates: prefixed && list.length > 0 ? alternatesFor(origin, locales, tail, list) : [],
      });
    }
  }
  return out;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>';
const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/** A `<urlset>` file. The `xhtml` namespace is declared when a URL has alternates. */
export function urlsetXml(urls: readonly SitemapUrl[]): string {
  const xhtml = urls.some((u) => u.alternates.length > 0);
  const items = urls.map((u) => {
    const parts = [`<loc>${escapeXml(u.loc)}</loc>`];
    if (u.lastmod !== undefined) parts.push(`<lastmod>${escapeXml(u.lastmod)}</lastmod>`);
    if (u.changefreq !== undefined) parts.push(`<changefreq>${u.changefreq}</changefreq>`);
    if (u.priority !== undefined) parts.push(`<priority>${u.priority.toFixed(1)}</priority>`);
    for (const a of u.alternates) {
      parts.push(`<xhtml:link rel="alternate" hreflang="${escapeXml(a.hreflang ?? '')}" href="${escapeXml(a.href)}"/>`);
    }
    return `<url>${parts.join('')}</url>`;
  });
  return `${XML_HEAD}\n<urlset xmlns="${NS}"${xhtml ? ` xmlns:xhtml="${XHTML_NS}"` : ''}>${items.join('')}</urlset>\n`;
}

/** One `<sitemap>` of the index. */
export interface SitemapFile {
  loc: string;
  lastmod?: string;
}

/** A `<sitemapindex>` file. */
export function sitemapIndexXml(files: readonly SitemapFile[]): string {
  const items = files.map((f) => `<sitemap><loc>${escapeXml(f.loc)}</loc>${f.lastmod !== undefined ? `<lastmod>${escapeXml(f.lastmod)}</lastmod>` : ''}</sitemap>`);
  return `${XML_HEAD}\n<sitemapindex xmlns="${NS}">${items.join('')}</sitemapindex>\n`;
}

/** The latest lastmod of some URLs, or undefined when none has one. */
export function latestLastmod(urls: readonly SitemapUrl[]): string | undefined {
  let best: { at: number; value: string } | undefined;
  for (const u of urls) {
    if (u.lastmod === undefined) continue;
    const at = Date.parse(u.lastmod);
    if (best === undefined || at > best.at) best = { at, value: u.lastmod };
  }
  return best?.value;
}

/** The file name of page `page` (1 based) of a locale: `sitemap-en.xml`, then `sitemap-en-2.xml`. */
export function sitemapFileName(segment: string, page: number): string {
  return page === 1 ? `sitemap-${segment}.xml` : `sitemap-${segment}-${page}.xml`;
}

/**
 * The locale and page of a file name, or undefined. A whole segment wins over a page number, so
 * `sitemap-es-419.xml` is the `es-419` locale when it is supported.
 */
export function parseSitemapFileName(file: string, locales: LocaleSet): { locale: string; page: number } | undefined {
  const m = /^sitemap-([a-z0-9-]+)\.xml$/.exec(file);
  if (m === null) return undefined;
  const name = m[1] ?? '';
  const bySegment = new Map(locales.supported.map((l) => [locales.segment(l), l]));
  const whole = bySegment.get(name);
  if (whole !== undefined) return { locale: whole, page: 1 };
  const paged = /^(.+)-([1-9][0-9]{0,8})$/.exec(name);
  if (paged === null) return undefined;
  const locale = bySegment.get(paged[1] ?? '');
  const page = Number(paged[2]);
  if (locale === undefined || page < 2) return undefined;
  return { locale, page };
}
