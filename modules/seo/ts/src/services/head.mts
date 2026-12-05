// Canonical and hreflang links of a page. The route table says if a page is
// in a `locales: 'prefix'` group. Such a page gets a canonical link, one alternate per supported
// locale and `x-default`. Any other page gets only a canonical link.
import type { RouteEntry, RouteTable } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { escapeXml } from './escape.mts';

/** The supported locales and the segment rule. The `i18n` resolver has this shape. */
export interface LocaleSet {
  readonly supported: readonly string[];
  readonly defaultLocale: string;
  /** The URL segment of a locale, for example `pt-br` for `pt-BR`. */
  segment(locale: string): string;
  /** The locale of a segment in any case, a full tag or a legacy segment. Optional. */
  fromSegment?(segment: string): string | undefined;
}

/** One `<link>` tag. */
export interface LinkTag {
  rel: 'canonical' | 'alternate';
  href: string;
  /** A BCP 47 tag or `x-default`. Only on an alternate. */
  hreflang?: string;
}

export interface HeadTagsInput {
  /** The matched route (`ctx.route`), or a route id or path pattern to look up in `routeTable`. */
  route: RouteEntry | string;
  /** The locale of the page. It must be a supported locale. */
  locale: string;
  /** The URL of the request. Its path gives the path parameters; its query is dropped. */
  url: URL | string;
  /** The tables to find `route` in when it is a string. */
  routeTable?: RouteTable | readonly RouteTable[];
  /** The public origin. The default is the origin of `url`. */
  origin?: string;
}

/** Finds a route by id, then by path pattern. Throws `seo.route.unknown` when no route matches. */
export function findRoute(route: RouteEntry | string, tables: RouteTable | readonly RouteTable[] | undefined): RouteEntry {
  if (typeof route !== 'string') return route;
  const list = tables === undefined ? [] : 'routes' in tables ? [tables] : tables;
  const all = list.flatMap((t) => t.routes);
  const found = all.find((r) => r.id === route) ?? all.find((r) => r.path === route && r.method === 'GET');
  if (found === undefined) {
    throw new LaunchwrightError('seo.route.unknown', `No GET route has the id or path "${route}"`, { context: { route } });
  }
  return found;
}

/** A path without trailing slashes. The root stays `/`. */
export function trimPath(path: string): string {
  const out = path.replace(/\/+$/, '');
  return out === '' ? '/' : out;
}

/**
 * The path of a prefixed page without its locale segment: `/pt-br/x` gives `/x`, `/pt-br` gives
 * `''`. A path whose first segment is not a locale segment is kept as it is.
 */
export function pathAfterLocale(pathname: string, locales: LocaleSet): string {
  const path = trimPath(pathname);
  const first = path.split('/')[1] ?? '';
  const known =
    first !== '' &&
    (locales.fromSegment !== undefined
      ? locales.fromSegment(first) !== undefined
      : locales.supported.some((l) => locales.segment(l) === first.toLowerCase()));
  const rest = known ? path.slice(first.length + 1) : path;
  return rest === '/' ? '' : rest;
}

/** The URL of a prefixed page in one locale. `rest` is the path after the locale segment. */
export function localeUrl(origin: string, locales: LocaleSet, locale: string, rest: string): string {
  return `${origin}/${locales.segment(locale)}${rest}`;
}

/** The hreflang alternates of a prefixed page: one per locale in `list`, then `x-default`. */
export function alternatesFor(origin: string, locales: LocaleSet, rest: string, list: readonly string[] = locales.supported): LinkTag[] {
  const tags: LinkTag[] = list.map((l) => ({ rel: 'alternate', hreflang: l, href: localeUrl(origin, locales, l, rest) }));
  if (list.includes(locales.defaultLocale)) {
    tags.push({ rel: 'alternate', hreflang: 'x-default', href: localeUrl(origin, locales, locales.defaultLocale, rest) });
  }
  return tags;
}

/**
 * The canonical link of a page, plus one hreflang alternate per supported locale and `x-default`
 * when the page is in a `locales: 'prefix'` group. `x-default` is the URL in the default locale.
 */
export function linkTags(input: HeadTagsInput, locales: LocaleSet): LinkTag[] {
  const route = findRoute(input.route, input.routeTable);
  const url = typeof input.url === 'string' ? new URL(input.url) : input.url;
  const origin = input.origin ?? url.origin;
  if (route.locales !== 'prefix') return [{ rel: 'canonical', href: `${origin}${trimPath(url.pathname)}` }];
  if (!locales.supported.includes(input.locale)) {
    throw new LaunchwrightError('seo.locale.unknown', `Locale "${input.locale}" is not a supported locale`, {
      context: { locale: input.locale, supported: locales.supported },
    });
  }
  const rest = pathAfterLocale(url.pathname, locales);
  return [{ rel: 'canonical', href: localeUrl(origin, locales, input.locale, rest) }, ...alternatesFor(origin, locales, rest)];
}

/** The `<link>` tags as HTML for a `<head>`. */
export function renderLinkTags(tags: readonly LinkTag[]): string {
  return tags
    .map((t) => (t.hreflang === undefined ? `<link rel="${t.rel}" href="${escapeXml(t.href)}">` : `<link rel="${t.rel}" hreflang="${escapeXml(t.hreflang)}" href="${escapeXml(t.href)}">`))
    .join('');
}
