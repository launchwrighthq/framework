import { LaunchwrightError, safeEqual, systemClock, z } from '@launchwrighthq/kernel';
import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { SIGNED_URL_SPEC_VERSION, type SignedUrlDriver, type SignedUrlSettings, type SignOptions } from './contract.mts';

const encoder = new TextEncoder();

/** Seven days: the default of `signedUrl.maxTtlSeconds`. */
export const BUNNY_MAX_TTL_SECONDS = 7 * 24 * 60 * 60;

/** The `signedUrl` table of the Bunny driver config (`edge.providers.bunny.signedUrl`). */
export const verifyConfig = z.looseObject({
  signedUrl: z
    .strictObject({
      /** Accept the older SHA-256 token in `verify`. Default false. */
      acceptLegacy: z.boolean().default(false),
      /** `verify` refuses an expiry more than this many seconds after now. */
      maxTtlSeconds: z.number().int().positive().default(BUNNY_MAX_TTL_SECONDS),
    })
    .default({ acceptLegacy: false, maxTtlSeconds: BUNNY_MAX_TTL_SECONDS }),
});

function base64url(bytes: ArrayBuffer): string {
  let text = '';
  for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The signed text of Bunny token authentication: the query parameters other than `token` and
 * `expires`, sorted by name, as raw `key=value` pairs joined with `&`.
 */
function signingData(url: URL): string {
  return [...url.searchParams.entries()]
    .filter(([k]) => k !== 'token' && k !== 'expires')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

/**
 * The advanced token of Bunny (https://docs.bunny.net/docs/cdn-token-authentication, advanced):
 * `"HS256-" + base64url(HMAC-SHA256(securityKey, path + expires + signingData))`.
 */
export async function bunnyToken(securityKey: string, path: string, expires: number, data = ''): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(securityKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `HS256-${base64url(await crypto.subtle.sign('HMAC', key, encoder.encode(`${path}${expires}${data}`)))}`;
}

/**
 * The older advanced token without the `HS256-` prefix: `base64url(SHA-256(securityKey + path +
 * expires + signingData))`. Bunny still accepts it.
 * `verify` accepts it only with `signedUrl.acceptLegacy = true`. `sign` writes only the HMAC form.
 */
export async function bunnyLegacyToken(securityKey: string, path: string, expires: number, data = ''): Promise<string> {
  return base64url(await crypto.subtle.digest('SHA-256', encoder.encode(`${securityKey}${path}${expires}${data}`)));
}

interface ZoneSecurity {
  ZoneSecurityEnabled?: boolean;
}

/**
 * Bunny Token Authentication on the pull zone of the config (`pullZoneId`). `securityKey` is the
 * pull zone security key. The key is never read from the API, written or logged. `verify` refuses
 * the older SHA-256 token unless `signedUrl.acceptLegacy` is true, and an expiry more than
 * `signedUrl.maxTtlSeconds` (default 7 days) after now.
 */
export class BunnySignedUrlDriver extends EdgeBaseDriver<SignedUrlSettings> implements SignedUrlDriver {
  private readonly api: BunnyApi;
  private readonly key: string;
  private readonly acceptLegacy: boolean;
  private readonly maxTtlSeconds: number;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'signedUrl', SIGNED_URL_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'signedUrl');
    this.key = this.api.need('securityKey');
    const opts = verifyConfig.parse(cfg).signedUrl;
    this.acceptLegacy = opts.acceptLegacy;
    this.maxTtlSeconds = opts.maxTtlSeconds;
  }

  async read(_s: SignedUrlSettings): Promise<EdgeState> {
    this.api.apiKey();
    const zone = await this.api.call<ZoneSecurity>('GET', `/pullzone/${this.api.pullZone()}`);
    return { verification: zone.ZoneSecurityEnabled === true ? 'on' : 'off' };
  }

  async apply(_s: SignedUrlSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    await this.api.call('POST', `/pullzone/${this.api.pullZone()}`, { ZoneSecurityEnabled: true });
  }

  async sign(url: string, opts: SignOptions): Promise<string> {
    if (!Number.isInteger(opts.expiresAt) || opts.expiresAt <= 0) {
      throw new LaunchwrightError('edge.signedUrl.expiry', 'expiresAt must be a positive whole number of Unix seconds', { context: { expiresAt: opts.expiresAt } });
    }
    const u = new URL(url);
    if (opts.scope === 'directory') return this.signDirectory(u, opts.expiresAt);
    u.searchParams.delete('token');
    u.searchParams.delete('expires');
    const token = await bunnyToken(this.key, u.pathname, opts.expiresAt, signingData(u));
    u.searchParams.set('token', token);
    u.searchParams.set('expires', String(opts.expiresAt));
    return u.toString();
  }

  /**
   * A directory token: it covers every file under the folder of the URL. The token covers the
   * folder, the expiry and `token_path=<folder>` (the raw value), and it rides the path
   * (`/bcdn_token=...&expires=...&token_path=<encoded folder>/<folder>/<file>`). A player resolves a
   * relative segment against the manifest URL and drops its query, so only the path form reaches
   * the segments.
   */
  private async signDirectory(u: URL, expiresAt: number): Promise<string> {
    if (u.search !== '') {
      throw new LaunchwrightError('edge.signedUrl.query', 'A directory token covers a path without a query', { context: { scope: 'directory' } });
    }
    const dir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
    const token = await bunnyToken(this.key, dir, expiresAt, `token_path=${dir}`);
    return `${u.origin}/bcdn_token=${token}&expires=${expiresAt}&token_path=${encodeURIComponent(dir)}${u.pathname}`;
  }

  /** Checks a directory token of the path form. */
  private async verifyDirectory(u: URL, now: number): Promise<boolean> {
    const at = u.pathname.indexOf('/', 1);
    if (at === -1) return false;
    const params = new URLSearchParams(u.pathname.slice(1, at));
    const rest = u.pathname.slice(at);
    const token = params.get('bcdn_token');
    const exp = params.get('expires');
    const dir = params.get('token_path');
    if (token === null || exp === null || dir === null || !/^[1-9]\d{0,11}$/.test(exp) || !dir.endsWith('/') || !rest.startsWith(dir)) return false;
    const expires = Number(exp);
    if (expires < now || expires - now > this.maxTtlSeconds || !token.startsWith('HS256-')) return false;
    return safeEqual(await bunnyToken(this.key, dir, expires, `token_path=${dir}`), token);
  }

  async verify(url: string, now: number = Math.floor(systemClock.now() / 1000)): Promise<boolean> {
    const u = new URL(url);
    if (u.pathname.startsWith('/bcdn_token=')) return this.verifyDirectory(u, now);
    const token = u.searchParams.get('token');
    const exp = u.searchParams.get('expires');
    if (token === null || exp === null || !/^[1-9]\d{0,11}$/.test(exp)) return false;
    const expires = Number(exp);
    if (expires < now || expires - now > this.maxTtlSeconds) return false;
    const legacy = !token.startsWith('HS256-');
    if (legacy && !this.acceptLegacy) return false;
    const data = signingData(u);
    const expected = legacy ? await bunnyLegacyToken(this.key, u.pathname, expires, data) : await bunnyToken(this.key, u.pathname, expires, data);
    return safeEqual(expected, token);
  }
}
