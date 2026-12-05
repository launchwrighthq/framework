import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** More sources of a document policy. Each one is an `http` or `https` origin, such as `https://media.example.com`. */
export interface DocumentCspSources {
  img?: readonly string[];
  media?: readonly string[];
  connect?: readonly string[];
}

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const HAS_SRC = /(^|\s)src\s*=/i;

/** The `sha256` source of each inline script of `html`, in document order. A script with `src` and an empty script give none. */
function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const [, attrs, body] of html.matchAll(SCRIPT)) {
    if (HAS_SRC.test(attrs ?? '') || body === undefined || body === '') continue;
    out.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return [...new Set(out)];
}

/** `source` as an origin. Throws `http.csp.invalid` for another scheme, credentials, a path, a query or a fragment. */
function origin(directive: string, source: string): string {
  const url = URL.canParse(source) ? new URL(source) : undefined;
  const plain = url !== undefined && (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' && url.username === '' && url.password === '';
  if (url === undefined || !plain || url.pathname !== '/' || url.search !== '' || url.hash !== '' || /[\s;,'"]/.test(source)) {
    throw new LaunchwrightError('http.csp.invalid', `Source "${source}" of ${directive} is not an http or https origin, such as https://media.example.com`, { context: { directive, source } });
  }
  return url.origin;
}

function sources(directive: string, list: readonly string[] | undefined): string {
  return (list ?? []).map((s) => ` ${origin(directive, s)}`).join('');
}

/**
 * The `Content-Security-Policy` of the document `html` of a client-rendered app: scripts of the
 * app itself and each inline script of the document by its sha256 hash, inline styles, images
 * from `data:` and `blob:`, media from `blob:`, and no frame around the document. `extra` adds
 * origins to `img-src`, `media-src` and `connect-src`. The hash covers the text of the script as
 * the document holds it, so compute the policy from the document that the answer sends.
 */
export function documentCsp(html: string, extra: DocumentCspSources = {}): string {
  const scripts = inlineScriptHashes(html)
    .map((h) => ` ${h}`)
    .join('');
  return [
    "default-src 'self'",
    `script-src 'self'${scripts}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${sources('img-src', extra.img)}`,
    `media-src 'self' blob:${sources('media-src', extra.media)}`,
    `connect-src 'self'${sources('connect-src', extra.connect)}`,
    "frame-ancestors 'none'",
  ].join('; ');
}
