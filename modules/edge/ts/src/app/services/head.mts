// `<head>` injection: canonical, hreflang alternates, x-default and page meta, from data that the
// build passes in. A crawler that runs no script still reads the right tags.
import { escapeHtml } from '@launchwrighthq/kernel';
import { pathLocale, type StandaloneSegments } from './locale.mts';

/** The meta of one page in one locale. */
export interface PageMeta {
  title?: string;
  description?: string;
  /** For example `noindex, nofollow`. Absent or `index` adds no robots tag. */
  robots?: string;
}

/** Head data that the build passes to the edge app. */
export interface HeadData {
  /** The canonical origin, for example `https://example.com`. Default: the origin of the request. */
  origin?: string;
  /** Page meta by the path without the locale segment (`/`, `/pricing`), then by locale tag. */
  pages?: Record<string, Record<string, PageMeta>>;
  /** Add canonical and hreflang links. Default true. */
  alternates?: boolean;
}

/** Escapes a value for an HTML attribute or element text. The kernel helper, kept under its public name. */
export { escapeHtml };

/** The tags to add to `<head>` and the language of the page. */
export function headTags(segments: StandaloneSegments, head: HeadData, url: URL): { tags: string[]; lang: string; dir: 'ltr' | 'rtl'; meta?: PageMeta } {
  const origin = (head.origin ?? url.origin).replace(/\/+$/, '');
  const { locale, segment, rest } = pathLocale(segments, url.pathname);
  const restPart = rest === '/' ? '' : rest;
  const href = (seg: string): string => `${origin}/${seg}${restPart}`;
  const tags: string[] = [];
  if (head.alternates !== false) {
    tags.push(`<link rel="canonical" href="${escapeHtml(href(segment))}">`);
    for (const e of segments.allLocaleSegments()) tags.push(`<link rel="alternate" hreflang="${escapeHtml(e.locale)}" href="${escapeHtml(href(e.segment))}">`);
    const def = segments.localeSegment(segments.DEFAULT_LOCALE) ?? segment;
    tags.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(href(def))}">`);
  }
  const forPath = head.pages?.[rest];
  const meta = forPath?.[locale] ?? forPath?.[segments.DEFAULT_LOCALE];
  const dir = segments.RTL_LOCALES?.includes(locale) ? 'rtl' : 'ltr';
  return { tags, lang: locale, dir, ...(meta !== undefined ? { meta } : {}) };
}

const TITLE_RE = /<title>[^<]*<\/title>/i;
const DESCRIPTION_RE = /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i;
const ROBOTS_RE = /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i;
const HTML_TAG_RE = /<html(\s[^>]*)?>/i;

function upsert(html: string, re: RegExp, tag: string, append: string[]): string {
  if (re.test(html)) return html.replace(re, () => tag);
  append.push(tag);
  return html;
}

/** Puts the tags into `</head>`, sets `<html lang dir>` and replaces the title, description and robots tags. */
export function injectHead(html: string, data: ReturnType<typeof headTags>): string {
  const append = [...data.tags];
  let out = html.replace(HTML_TAG_RE, (_m, attrs: string | undefined) => {
    const kept = (attrs ?? '').replace(/\s(lang|dir)="[^"]*"/gi, '');
    return `<html lang="${escapeHtml(data.lang)}" dir="${data.dir}"${kept}>`;
  });
  const meta = data.meta;
  if (meta?.title !== undefined) out = upsert(out, TITLE_RE, `<title>${escapeHtml(meta.title)}</title>`, append);
  if (meta?.description !== undefined) out = upsert(out, DESCRIPTION_RE, `<meta name="description" content="${escapeHtml(meta.description)}">`, append);
  if (meta?.robots !== undefined && meta.robots !== 'index') out = upsert(out, ROBOTS_RE, `<meta name="robots" content="${escapeHtml(meta.robots)}">`, append);
  if (append.length === 0) return out;
  const at = out.search(/<\/head>/i);
  return at === -1 ? out : `${out.slice(0, at)}${append.join('')}${out.slice(at)}`;
}
