// What the rules that a staticSite deploy sent do to one request. The `files` form follows the
// Cloudflare Pages reading of `_redirects` and `_headers`. The `url` form follows the wildcard
// URL triggers of an edge rule.
import type { HeaderRule, RedirectRule, SentRules, UrlRule } from '../drivers/staticSite/contract.mts';

/** The answer of the edge to one request: a redirect, and the response headers by lower-case name. */
export interface StaticRoute {
  redirect?: { status: number; location: string };
  headers: Record<string, string>;
}

const escape = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** A Pages path pattern as a regex: `:name` is one segment, `*` is the rest (`splat`). */
function pagesPattern(path: string): RegExp {
  const body = path
    .split('/')
    .map((seg) => (seg === '*' ? '(?<splat>.*)' : seg.startsWith(':') ? `(?<${seg.slice(1)}>[^/]+)` : escape(seg).replaceAll('*', '(?<splat>.*)')))
    .join('/');
  return new RegExp(`^${body}$`);
}

function pagesRedirect(rules: readonly RedirectRule[], url: URL): StaticRoute['redirect'] {
  for (const r of rules) {
    const m = pagesPattern(r.from).exec(url.pathname);
    if (m === null) continue;
    const to = r.to.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (all, name: string) => m.groups?.[name] ?? all);
    return { status: r.status, location: new URL(to, url).toString() };
  }
  return undefined;
}

function pagesHeaders(blocks: readonly HeaderRule[], url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of blocks) {
    if (!pagesPattern(b.path).test(url.pathname)) continue;
    for (const [name, value] of b.headers) out[name.toLowerCase()] = value;
  }
  return out;
}

/** A wildcard URL pattern as a regex: `*` matches any characters, `/` included. */
function wildcard(pattern: string): RegExp {
  return new RegExp(`^${pattern.split('*').map(escape).join('.*')}$`);
}

function applies(rule: UrlRule, url: URL): boolean {
  const target = `${url.protocol}//${url.host}${url.pathname}`;
  return rule.any.some((p) => wildcard(p).test(target)) && !rule.none.some((p) => wildcard(p).test(target));
}

/** Expands `%{Path.N}` and `%{Path.N-}` with the segments of the request path. */
function expand(to: string, url: URL): string {
  const segments = url.pathname.split('/').slice(1);
  return to.replace(/%\{Path\.(\d+)(-?)\}/g, (_all, n: string, rest: string) => (rest === '-' ? segments.slice(Number(n)).join('/') : (segments[Number(n)] ?? '')));
}

function urlRoute(rules: readonly UrlRule[], url: URL): StaticRoute {
  const route: StaticRoute = { headers: {} };
  for (const r of rules) {
    if (!applies(r, url)) continue;
    if (r.redirect !== undefined && route.redirect === undefined) route.redirect = { status: r.redirect.status, location: new URL(expand(r.redirect.to, url), url).toString() };
    if (r.header !== undefined) route.headers[r.header.name.toLowerCase()] = r.header.value;
  }
  return route;
}

/** The redirect and the headers that `rules` give a request for the absolute `url`. */
export function routeOf(rules: SentRules, url: string): StaticRoute {
  const u = new URL(url);
  if (rules.format === 'url') return urlRoute(rules.rules, u);
  const redirect = pagesRedirect(rules.redirects, u);
  return { ...(redirect === undefined ? {} : { redirect }), headers: pagesHeaders(rules.headers, u) };
}
