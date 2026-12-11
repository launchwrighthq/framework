import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/**
 * More sources of a document policy. A host source is an `http` or `https` origin, such as
 * `https://media.example.com`, or an origin with one leading wildcard label, such as
 * `https://*.google-analytics.com`. A `script` source may also hold a path, such as
 * `https://www.googletagmanager.com/gtag/`. `worker` also takes `'self'` and `blob:`, and `script`
 * takes `'unsafe-eval'`.
 */
export interface DocumentCspSources {
  img?: readonly string[];
  media?: readonly string[];
  connect?: readonly string[];
  script?: readonly string[];
  worker?: readonly string[];
}

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const HAS_SRC = /(^|\s)src\s*=/i;
const WILDCARD = '*.';
const IP_HOST = /^(\[.*\]|[\d.]+)$/;
const KEYWORDS: Readonly<Record<string, readonly string[]>> = { 'script-src': ["'unsafe-eval'"], 'worker-src': ["'self'", 'blob:'] };
/** The directives whose sources may hold a path. A path narrows a host to its scripts under that path. */
const PATH_DIRECTIVES: ReadonlySet<string> = new Set(['script-src']);
/** The last directives of every document policy. `securityHeadersConfig` holds the same `object-src` and `base-uri`. */
const DOCUMENT_CSP_FIXED = Object.freeze(["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]);

/** The `sha256` source of each inline script of `html`, in document order. A script with `src` and an empty script give none. */
function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const [, attrs, body] of html.matchAll(SCRIPT)) {
    if (HAS_SRC.test(attrs ?? '') || body === undefined || body === '') continue;
    out.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return [...new Set(out)];
}

function refuse(directive: string, source: string): never {
  const keywords = (KEYWORDS[directive] ?? []).join(', ');
  const also = keywords === '' ? '' : `, or one of ${keywords}`;
  const path = PATH_DIRECTIVES.has(directive) ? ' with an optional path' : '';
  throw new LaunchwrightError('http.csp.invalid', `Source "${source}" of ${directive} is not an http or https origin${path}, such as https://media.example.com or https://*.example.com${also}`, {
    context: { directive, source },
  });
}

/**
 * `source` as an origin, with its path for a directive of `PATH_DIRECTIVES`. A wildcard is allowed
 * only as the whole first label of a domain with two labels or more. Throws `http.csp.invalid` for
 * another scheme, credentials, a path elsewhere, a query, a fragment or a wildcard elsewhere.
 */
function origin(directive: string, source: string): string {
  const at = source.indexOf('://');
  const wild = at > 0 && source.startsWith(WILDCARD, at + 3);
  const bare = wild ? `${source.slice(0, at + 3)}${source.slice(at + 3 + WILDCARD.length)}` : source;
  const url = !bare.includes('*') && URL.canParse(bare) ? new URL(bare) : undefined;
  const plain = url !== undefined && (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' && url.username === '' && url.password === '';
  const pathOk = url !== undefined && (url.pathname === '/' || PATH_DIRECTIVES.has(directive));
  if (url === undefined || !plain || !pathOk || url.search !== '' || url.hash !== '' || /[\s;,'"]/.test(source)) refuse(directive, source);
  const path = url.pathname === '/' ? '' : url.pathname;
  if (!wild) return `${url.origin}${path}`;
  if (!url.hostname.includes('.') || IP_HOST.test(url.hostname)) refuse(directive, source);
  return `${url.protocol}//${WILDCARD}${url.host}${path}`;
}

function sources(directive: string, list: readonly string[] | undefined): string {
  const keywords = KEYWORDS[directive] ?? [];
  return (list ?? []).map((s) => ` ${keywords.includes(s) ? s : origin(directive, s)}`).join('');
}

/**
 * The `Content-Security-Policy` of the document `html` of a client-rendered app: scripts of the
 * app itself and each inline script of the document by its sha256 hash, inline styles, images
 * from `data:` and `blob:`, media from `blob:`, and no frame around the document. `extra` adds
 * sources to `script-src`, `img-src`, `media-src` and `connect-src`. `extra.worker` adds a
 * `worker-src` directive with exactly its sources; with no worker source the policy has none.
 * Every policy ends with `DOCUMENT_CSP_FIXED`: no frame, no plugin, and the base URL and form
 * targets of the origin only. The hash covers the text of the script as the document holds it, so compute the policy from
 * the document that the answer sends.
 */
export function documentCsp(html: string, extra: DocumentCspSources = {}): string {
  const scripts = inlineScriptHashes(html)
    .map((h) => ` ${h}`)
    .join('');
  const worker = sources('worker-src', extra.worker);
  return [
    "default-src 'self'",
    `script-src 'self'${scripts}${sources('script-src', extra.script)}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${sources('img-src', extra.img)}`,
    `media-src 'self' blob:${sources('media-src', extra.media)}`,
    `connect-src 'self'${sources('connect-src', extra.connect)}`,
    ...(worker === '' ? [] : [`worker-src${worker}`]),
    ...DOCUMENT_CSP_FIXED,
  ].join('; ');
}
