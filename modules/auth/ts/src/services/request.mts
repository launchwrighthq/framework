// The facts of a request that `auth` reads: the place (edge headers only after a trusted proxy),
// the bearer token, and the client headers of a sign-in.
import { formatIp, type HttpConfig, inCidr, parseCidr, parseIp, type RequestContext, unmapIp } from '@launchwrighthq/http';
import { CONFIG, LaunchwrightError } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';
import type { Place } from '../schema/index.mts';
import { SURFACES, type Surface } from './devices.mts';
import { placeOf } from './place.mts';
import type { Transport } from './sessions.mts';

/** The client headers of a sign-in and of a device report. */
export const DEVICE_HEADER = 'x-lw-device';
export const SURFACE_HEADER = 'x-lw-surface';
export const TRANSPORT_HEADER = 'x-lw-transport';
export const TIMEZONE_HEADER = 'x-lw-timezone';
export const REMEMBER_HEADER = 'x-lw-remember';

const DEVICE_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const BEARER = /^Session\s+([A-Za-z0-9_-]{43})$/i;
const SESSION_SCHEME = /^Session(?:\s|$)/i;

/**
 * True when the request came through a trusted proxy: the peer address is in an address or range
 * of `http.trustedProxies`, or `clientIp` took the client address from `X-Forwarded-For` (which it
 * does only through a trusted hop, such as a named preset). Only then an edge header counts.
 */
export function edgeTrusted(ctx: RequestContext): boolean {
  if (ctx.remoteAddr === undefined) return false;
  const peer = parseIp(ctx.remoteAddr);
  if (peer === null) return false;
  for (const entry of trustedProxies(ctx)) {
    // An entry that is not an address names a preset of `http`; the second rule below covers it.
    if (parseIp(entry.split('/')[0]?.trim() ?? '') === null) continue;
    if (inCidr(unmapIp(peer), parseCidr(entry))) return true;
  }
  return ctx.ip !== undefined && ctx.ip !== formatIp(unmapIp(peer));
}

/** The entries of `http.trustedProxies`. An app without an `http` section trusts no proxy. */
function trustedProxies(ctx: RequestContext): readonly string[] {
  try {
    return ctx.get(CONFIG).section<Partial<HttpConfig>>('http').trustedProxies ?? [];
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return [];
    throw err;
  }
}

/** The place of the request: address, device, and the edge headers of `auth.edge` behind a trusted proxy. */
export function requestPlace(ctx: RequestContext): Place {
  const cfg = ctx.get(CONFIG).section<AuthConfig>('auth');
  const edge = { ...cfg.edge, ...(cfg.edge.country === undefined && cfg.countryHeader !== undefined ? { country: cfg.countryHeader } : {}) };
  return placeOf(ctx.req, ctx.ip, { edge, trusted: edgeTrusted(ctx) });
}

/** The session token of `Authorization: Session <token>`, or undefined. */
export function bearerToken(req: Request): string | undefined {
  const m = BEARER.exec(req.headers.get('authorization')?.trim() ?? '');
  return m?.[1];
}

/** True when the `Authorization` header has the scheme `Session`, with a well-formed token or not. */
export function sessionScheme(req: Request): boolean {
  return SESSION_SCHEME.test(req.headers.get('authorization')?.trim() ?? '');
}

/** The client facts of a sign-in: device key, surface, transport, `remember` and time zone. */
export function clientFacts(req: Request): { deviceKey?: string; surface?: Surface; transport?: Transport; remember?: boolean; timezone?: string } {
  const key = req.headers.get(DEVICE_HEADER)?.trim();
  const surface = req.headers.get(SURFACE_HEADER)?.trim() as Surface | undefined;
  const transport = req.headers.get(TRANSPORT_HEADER)?.trim();
  const remember = req.headers.get(REMEMBER_HEADER)?.trim();
  const timezone = req.headers.get(TIMEZONE_HEADER)?.trim();
  return {
    ...(key !== undefined && DEVICE_KEY.test(key) ? { deviceKey: key } : {}),
    ...(surface !== undefined && SURFACES.includes(surface) ? { surface } : {}),
    ...(transport === 'bearer' ? { transport: 'bearer' as const } : {}),
    ...(remember === '0' || remember === 'false' ? { remember: false } : {}),
    ...(timezone !== undefined && timezone !== '' ? { timezone: timezone.slice(0, 64) } : {}),
  };
}
