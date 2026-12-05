import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';

/** The version of the `staticSite` driver interface. A breaking change bumps it. */
export const STATIC_SITE_SPEC_VERSION = '1';

/** `[staticSite]` settings: the site, its custom domains and the production branch. */
export const staticSiteSettings = z.strictObject({
  /** The Pages project (Cloudflare) or the storage zone (Bunny) of the site. */
  project: z.string().regex(/^[a-z0-9][a-z0-9-]{0,57}$/, 'must be lower case letters, digits and dashes, 58 characters or fewer'),
  /** Custom domains that serve the site. */
  domains: z.array(z.string().min(1)).default([]),
  /** The production branch of a Pages project. Default `main`. */
  branch: z.string().min(1).default('main'),
});
export type StaticSiteSettings = z.infer<typeof staticSiteSettings>;

/** One key for the site and one per domain: `site <project>` and `domain <host>`. */
export function staticSiteState(s: StaticSiteSettings): EdgeState {
  return {
    [`site ${s.project}`]: { branch: s.branch },
    ...Object.fromEntries(s.domains.map((d) => [`domain ${d.toLowerCase()}`, s.project])),
  };
}

/** The changes with the `site` change first, so a domain change finds its site. */
export function siteFirst(changes: readonly EdgeChange[]): EdgeChange[] {
  return [...changes].sort((a, b) => Number(b.key.startsWith('site ')) - Number(a.key.startsWith('site ')));
}

/** One file of a static site. `path` starts with `/`, for example `/en/pricing.html`. */
export interface StaticFile {
  path: string;
  body: Uint8Array;
  /** Default: from the file extension. */
  contentType?: string;
}

/**
 * The files of one deploy. `/_redirects` and `/_headers` hold the rules in the Cloudflare Pages
 * format (`client` `prerender()` writes both). A driver applies them in its own way.
 */
export interface StaticSite {
  project: string;
  files: readonly StaticFile[];
  /** Default `main`. */
  branch?: string;
}

export interface StaticDeployment {
  project: string;
  /** The URL of the deployment. */
  url: string;
  /** The page and asset files of the site, without `_redirects` and `_headers`. */
  files: number;
  /** The files that the provider did not hold yet. */
  uploaded: number;
  /** The redirect and header rules that the deploy sent to the provider. */
  rules: SentRules;
}

/** Hosts a folder of static files on the provider's static hosting. */
export interface StaticSiteDriver extends EdgeDriver<StaticSiteSettings> {
  deploy(site: StaticSite): Promise<StaticDeployment>;
  /**
   * How an operator puts the previous deployment of `project` back on this provider, after a
   * deploy fails its probe. Absent: the deploy names the generic step (deploy the previous build again).
   */
  rollbackHint?(project: string): string;
}

/** The rule files of a static site. They are not served as files. */
export const RULE_FILES = ['/_redirects', '/_headers'] as const;

/** True for `/_redirects` and `/_headers`. */
export function isRuleFile(path: string): boolean {
  return (RULE_FILES as readonly string[]).includes(path);
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  xml: 'application/xml',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  wasm: 'application/wasm',
};

/** The content type of a file: `contentType`, else from the extension, else `application/octet-stream`. */
export function contentTypeOf(file: Pick<StaticFile, 'path' | 'contentType'>): string {
  if (file.contentType !== undefined) return file.contentType;
  const ext = /\.([a-z0-9]+)$/i.exec(file.path)?.[1]?.toLowerCase() ?? '';
  return TYPES[ext] ?? 'application/octet-stream';
}

/** One rule of a `_redirects` file. */
export interface RedirectRule {
  from: string;
  to: string;
  status: number;
}

/** The rules of a `_redirects` file: `from to [status]` per line. `#` starts a comment. */
export function parseRedirects(text: string): RedirectRule[] {
  const out: RedirectRule[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [from, to, status] = line.split(/\s+/);
    if (from === undefined || to === undefined) continue;
    out.push({ from, to, status: status === undefined ? 302 : Number(status) });
  }
  return out;
}

/**
 * A rule in URL pattern form. A pattern is `scheme://host/path`, `*` matches any characters, and
 * the query is not part of the match. The rule applies to a URL that matches a pattern of `any`
 * and no pattern of `none`. A redirect `to` may hold `%{Path.N}` (path segment N, from 0) and
 * `%{Path.N-}` (segment N to the end).
 */
export interface UrlRule {
  any: string[];
  none: string[];
  redirect?: { to: string; status: number };
  header?: { name: string; value: string };
}

/**
 * The rules of a deploy as the provider gets them: the `_redirects` and `_headers` files, which
 * the provider reads in the Cloudflare Pages way, or URL rules.
 */
export type SentRules = { format: 'files'; redirects: RedirectRule[]; headers: HeaderRule[] } | { format: 'url'; rules: UrlRule[] };

/** The text of the file `path` of a deploy, or `''` when the deploy has no such file. */
export function fileText(site: StaticSite, path: string): string {
  const f = site.files.find((x) => x.path === path);
  return f === undefined ? '' : new TextDecoder().decode(f.body);
}

/** The rules of a driver that sends `/_redirects` and `/_headers` as files. */
export function fileRules(site: StaticSite): SentRules {
  return { format: 'files', redirects: parseRedirects(fileText(site, '/_redirects')), headers: parseHeaders(fileText(site, '/_headers')) };
}

/** One block of a `_headers` file: a path pattern and its headers. */
export interface HeaderRule {
  path: string;
  headers: Array<[string, string]>;
}

/** The blocks of a `_headers` file: a path line, then indented `Name: value` lines. */
export function parseHeaders(text: string): HeaderRule[] {
  const out: HeaderRule[] = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      out.push({ path: raw.trim(), headers: [] });
      continue;
    }
    const at = raw.indexOf(':');
    const block = out[out.length - 1];
    if (at === -1 || block === undefined) continue;
    block.headers.push([raw.slice(0, at).trim(), raw.slice(at + 1).trim()]);
  }
  return out;
}
