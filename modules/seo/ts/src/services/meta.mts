// Title, description and robots of each page route, from the i18n catalogs, and the head upsert
// that replaces the tags of a static shell in place of adding a second copy.
import type { RouteEntry, RouteTable } from '@launchwrighthq/http';
import { escapeXml } from './escape.mts';
import type { LinkTag, LocaleSet } from './head.mts';
import type { MetaTag } from './og.mts';

/** The i18n namespace of the page meta: keys `seo.<page>.title` and `seo.<page>.description`. */
export const SEO_NAMESPACE = 'seo';

/** The meta of one page in one locale. The edge app reads the same shape (`head.pages`). */
export interface PageMeta {
  title?: string;
  description?: string;
  /** For example `noindex, nofollow`. Absent for a page that crawlers may index. */
  robots?: string;
}

/** The part of the i18n `Messages` that the page meta reads. */
export interface MetaMessages {
  readonly sourceLocale: string;
  has(locale: string, key: string): boolean;
  t(locale: string, key: string, values?: Record<string, unknown>): string;
}

/** The page key of a route in the catalog: its id, else its page name. */
export function metaKey(route: RouteEntry): string {
  return route.id ?? route.page ?? route.path;
}

/**
 * The robots value of a route: `noindex, nofollow` for a page behind `auth` or `permission`, and
 * the `robots` field of its `pages()` data when it sets one (`noindex` for an unlisted page).
 */
export function routeRobots(route: RouteEntry): string | undefined {
  const own = route.meta?.robots;
  if (typeof own === 'string' && own !== '') return own === 'index' ? undefined : own;
  if ((route.auth !== undefined && route.auth.length > 0) || route.permission !== undefined) return 'noindex, nofollow';
  return undefined;
}

/**
 * The title, description and robots of a route in a locale. The text comes from
 * `seo.<page>.title` and `seo.<page>.description`, with `values` (for example `{ brand }`) and the
 * fallback of the source locale. A key that neither locale holds gives no field.
 */
export function pageMeta(route: RouteEntry, locale: string, messages: MetaMessages, values: Record<string, unknown> = {}): PageMeta {
  const key = metaKey(route);
  const text = (field: 'title' | 'description'): string | undefined => {
    const k = `${SEO_NAMESPACE}.${key}.${field}`;
    return messages.has(locale, k) || messages.has(messages.sourceLocale, k) ? messages.t(locale, k, values) : undefined;
  };
  const title = text('title');
  const description = text('description');
  const robots = routeRobots(route);
  return { ...(title !== undefined ? { title } : {}), ...(description !== undefined ? { description } : {}), ...(robots !== undefined ? { robots } : {}) };
}

/** The `<meta>` tags of page meta: description, robots, and og:title, og:description, og:url and og:locale. */
export function metaTags(meta: PageMeta, extra: { url?: string; locale?: string } = {}): MetaTag[] {
  const tags: MetaTag[] = [];
  if (meta.description !== undefined) tags.push({ name: 'description', content: meta.description });
  if (meta.robots !== undefined) tags.push({ name: 'robots', content: meta.robots });
  if (meta.title !== undefined) tags.push({ property: 'og:title', content: meta.title });
  if (meta.description !== undefined) tags.push({ property: 'og:description', content: meta.description });
  if (extra.url !== undefined) tags.push({ property: 'og:url', content: extra.url });
  if (extra.locale !== undefined) tags.push({ property: 'og:locale', content: extra.locale.replace('-', '_') });
  return tags;
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces the first match of `re` with `tag`, else adds `tag` to `append`. Later copies of the same tag go. */
function upsert(html: string, re: RegExp, tag: string, append: string[]): string {
  let first = true;
  const out = html.replace(re, () => {
    if (!first) return '';
    first = false;
    return tag;
  });
  if (first) append.push(tag);
  return out;
}

/**
 * Puts the head of a page into an HTML document: the `<title>`, each `<meta>` by its `name` or
 * `property`, and each `<link>` by its `rel` and `hreflang`. A tag that the document holds is
 * replaced, and a second copy goes, so a static shell never shows two titles. The other tags go
 * before `</head>`. Values are escaped.
 */
export function upsertHead(html: string, head: { title?: string; meta?: readonly MetaTag[]; links?: readonly LinkTag[]; lang?: string }): string {
  const append: string[] = [];
  let out = html;
  if (head.lang !== undefined) {
    const lang = escapeXml(head.lang);
    out = out.replace(/<html(\s[^>]*)?>/i, (_m, attrs: string | undefined) => `<html lang="${lang}"${(attrs ?? '').replace(/\slang="[^"]*"/i, '')}>`);
  }
  if (head.title !== undefined) out = upsert(out, /<title(\s[^>]*)?>[^<]*<\/title>/gi, `<title>${escapeXml(head.title)}</title>`, append);
  for (const t of head.meta ?? []) {
    const [attr, key] = 'property' in t ? ['property', t.property] : ['name', t.name];
    const re = new RegExp(`<meta\\s[^>]*${attr}="${escapeRe(escapeXml(key))}"[^>]*>`, 'gi');
    out = upsert(out, re, `<meta ${attr}="${escapeXml(key)}" content="${escapeXml(t.content)}">`, append);
  }
  for (const l of head.links ?? []) {
    const hreflang = l.hreflang === undefined ? '' : `[^>]*hreflang="${escapeRe(escapeXml(l.hreflang))}"`;
    const re = l.hreflang === undefined ? new RegExp(`<link\\s[^>]*rel="${l.rel}"(?![^>]*hreflang=)[^>]*>`, 'gi') : new RegExp(`<link\\s(?=[^>]*rel="${l.rel}")${hreflang}[^>]*>`, 'gi');
    const tag = l.hreflang === undefined ? `<link rel="${l.rel}" href="${escapeXml(l.href)}">` : `<link rel="${l.rel}" hreflang="${escapeXml(l.hreflang)}" href="${escapeXml(l.href)}">`;
    out = upsert(out, re, tag, append);
  }
  if (append.length === 0) return out;
  const at = out.search(/<\/head>/i);
  return at === -1 ? `${append.join('')}${out}` : `${out.slice(0, at)}${append.join('')}${out.slice(at)}`;
}

/**
 * The page meta of every page route without a path parameter, by path and then by locale: the
 * `head.pages` input of the `edge` app (`createEdgeApp({ head })`). A route without any field is
 * left out.
 */
export function headManifest(input: { routes: RouteTable | readonly RouteTable[]; locales: LocaleSet; messages: MetaMessages; values?: Record<string, unknown> }): Record<string, Record<string, PageMeta>> {
  const tables = 'routes' in input.routes ? [input.routes as RouteTable] : (input.routes as readonly RouteTable[]);
  const out: Record<string, Record<string, PageMeta>> = {};
  for (const route of tables.flatMap((t) => t.routes)) {
    if (route.kind !== 'page' || route.method !== 'GET' || /[:*]/.test(route.path)) continue;
    const locales = route.locales === 'prefix' ? input.locales.supported : [input.locales.defaultLocale];
    for (const locale of locales) {
      const meta = pageMeta(route, locale, input.messages, input.values);
      if (Object.keys(meta).length === 0) continue;
      (out[route.path] ??= {})[locale] = meta;
    }
  }
  return out;
}
