// The signed URL token of the framework. Cloudflare and Fastly have no turnkey
// signed URL product, so the signer (`signedUrl` driver) and the edge app share this code.
//
//   lw_sig = base64url( HMAC-SHA256( key, canonicalPath(pathname) + "\n" + lw_exp ) )
//
// `lw_exp` is the end of validity in Unix seconds. The token covers the path and the expiry; other
// query parameters are not signed. The code uses WebCrypto, so it runs on Node and on every edge
// runtime. The check compares with `safeEqual` of the kernel.
import { LaunchwrightError, safeEqual, systemClock } from '@launchwrighthq/kernel';

/** The query parameters of the token. */
export const SIGNED_URL_PARAMS = { expires: 'lw_exp', signature: 'lw_sig' } as const;

export type SignedUrlCheck = { ok: true; expiresAt: number } | { ok: false; reason: 'missing' | 'expired' | 'invalid' };

const encoder = new TextEncoder();

function base64url(bytes: ArrayBuffer): string {
  let text = '';
  for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signature(key: string, pathname: string, expiresAt: number): Promise<string> {
  const k = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(await crypto.subtle.sign('HMAC', k, encoder.encode(`${pathname}\n${expiresAt}`)));
}

const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/**
 * The canonical form of a URL path, so that the edge check and the origin read the same path.
 * Undefined when the path is ambiguous: a `%2F`, `%5C` or `%2E` escape, a bad escape, an empty
 * segment (`//`, a trailing slash is allowed), a `.` or `..` segment, a backslash, a `;`, NUL or
 * another control character. An escape of an unreserved character is decoded; the hex digits of
 * every other escape are uppercase.
 */
export function canonicalPath(path: string): string | undefined {
  if (!path.startsWith('/')) return undefined;
  const parts = path.slice(1).split('/');
  const out: string[] = [];
  for (const [i, part] of parts.entries()) {
    if (part === '' && i !== parts.length - 1) return undefined;
    if ([...part].some((ch) => ch < ' ' || ch === '\u007f' || ch === '\\' || ch === ';')) return undefined;
    let bad = false;
    const decoded = part.replace(/%([0-9A-Fa-f]{2})?/g, (_m, hex: string | undefined) => {
      const code = hex === undefined ? -1 : parseInt(hex, 16);
      if (code < 0x20 || code === 0x7f || code === 0x2f || code === 0x5c || code === 0x2e) {
        bad = true;
        return '';
      }
      const ch = String.fromCharCode(code);
      return UNRESERVED.test(ch) ? ch : `%${(hex ?? '').toUpperCase()}`;
    });
    if (bad || decoded === '.' || decoded === '..') return undefined;
    out.push(decoded);
  }
  return `/${out.join('/')}`;
}

/** `url` with `lw_exp` and `lw_sig` set. An old token in `url` is replaced. The token covers the canonical path. */
export async function signUrl(url: string, key: string, expiresAt: number): Promise<string> {
  if (!Number.isInteger(expiresAt) || expiresAt <= 0) throw new LaunchwrightError('edge.signed_url.expires', 'expiresAt must be a positive whole number of Unix seconds', { context: { expiresAt } });
  const u = new URL(url);
  const path = canonicalPath(u.pathname);
  if (path === undefined) throw new LaunchwrightError('edge.signed_url.path', `The path "${u.pathname}" has no canonical form`, { context: { path: u.pathname } });
  u.pathname = path;
  u.searchParams.delete(SIGNED_URL_PARAMS.signature);
  u.searchParams.set(SIGNED_URL_PARAMS.expires, String(expiresAt));
  u.searchParams.set(SIGNED_URL_PARAMS.signature, await signature(key, u.pathname, expiresAt));
  return u.toString();
}

/** Checks the token of `url` at `now` (Unix seconds). */
export async function checkSignedUrl(url: string | URL, key: string, now: number = Math.floor(systemClock.now() / 1000)): Promise<SignedUrlCheck> {
  const u = typeof url === 'string' ? new URL(url) : url;
  const exp = u.searchParams.get(SIGNED_URL_PARAMS.expires);
  const sig = u.searchParams.get(SIGNED_URL_PARAMS.signature);
  if (exp === null || sig === null) return { ok: false, reason: 'missing' };
  if (!/^[1-9]\d{0,11}$/.test(exp)) return { ok: false, reason: 'invalid' };
  const expiresAt = Number(exp);
  const path = canonicalPath(u.pathname);
  if (path === undefined) return { ok: false, reason: 'invalid' };
  const expected = await signature(key, path, expiresAt);
  if (!safeEqual(expected, sig)) return { ok: false, reason: 'invalid' };
  if (expiresAt < now) return { ok: false, reason: 'expired' };
  return { ok: true, expiresAt };
}
