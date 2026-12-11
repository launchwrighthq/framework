// The cookies that a server GA4 send reads: `_ga` (the client id of the tag), `_ga_<stream>` (the
// session of one stream), `lw_cid` (the client id of server mode) and `lw_consent`.
import { CONSENT_COOKIE, type ConsentState, type ConsentValue } from '../browser/services/consent.mts';

/** The client id cookie of server mode, set by the collect route. */
export const CLIENT_ID_COOKIE = 'lw_cid';

/** The part of a request that the cookie readers take. */
export type CookieSource = Pick<Request, 'headers'>;

function decoded(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch (err) {
    if (err instanceof URIError) return raw;
    throw err;
  }
}

/** The value of cookie `name` in the `Cookie` header of `request`, or undefined. */
export function requestCookie(request: CookieSource | undefined, name: string): string | undefined {
  const header = request?.headers.get('cookie');
  if (header === null || header === undefined) return undefined;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at).trim() !== name) continue;
    return decoded(part.slice(at + 1).trim());
  }
  return undefined;
}

const CLIENT_ID = /^\d{1,20}\.\d{1,20}$/;

/** True for a client id of the form that `_ga` and `lw_cid` hold: `<digits>.<digits>`. */
export function isClientId(value: string | undefined): value is string {
  return value !== undefined && CLIENT_ID.test(value);
}

/**
 * The client id of a `lw_cid` value: `111.222`, or `111.222.<signature>` as the collect route
 * sets it. This reads the id only and checks no signature. Undefined for another form.
 */
export function cookieClientId(value: string | undefined): string | undefined {
  if (isClientId(value)) return value;
  return /^(\d{1,20}\.\d{1,20})\.[A-Za-z0-9_-]{43}$/.exec(value ?? '')?.[1];
}

/** The client id of a `_ga` value: `GA1.1.111.222` gives `111.222`. Undefined for another form. */
export function gaClientId(value: string | undefined): string | undefined {
  const m = /^GA\d\.\d+\.(\d{1,20}\.\d{1,20})$/.exec(value ?? '');
  return m?.[1];
}

/** The cookie name of the session of one stream: `_ga_<id without G->`. */
export function streamCookieName(measurementId: string): string {
  return `_ga_${measurementId.replace(/^G-/, '')}`;
}

/** The session that a `_ga_<stream>` cookie holds. */
export interface StreamSession {
  /** The session start in Unix seconds, as GA4 sends it in `session_id`. */
  id: number;
  /** The session count of the client, 1 for the first session. */
  number: number;
}

function session(id: string | undefined, num: string | undefined): StreamSession | undefined {
  const sid = Number(id);
  const n = Number(num);
  return Number.isSafeInteger(sid) && sid > 0 && Number.isSafeInteger(n) && n > 0 ? { id: sid, number: n } : undefined;
}

/**
 * The session of a `_ga_<stream>` value in the `GS1` form (`GS1.1.<id>.<number>.<engaged>...`)
 * or the `GS2` form (`GS2.1.s<id>$o<number>$g<engaged>...`). Undefined for another form.
 */
export function parseStreamCookie(value: string | undefined): StreamSession | undefined {
  if (value === undefined) return undefined;
  const gs1 = /^GS1\.\d+\.(\d+)\.(\d+)(?:\.|$)/.exec(value);
  if (gs1) return session(gs1[1], gs1[2]);
  const gs2 = /^GS2\.\d+\.(.+)$/.exec(value);
  if (!gs2) return undefined;
  const fields = new Map((gs2[1] as string).split('$').map((f) => [f.charAt(0), f.slice(1)] as const));
  return session(fields.get('s'), fields.get('o'));
}

const LETTER: Record<string, ConsentValue> = { g: 'granted', d: 'denied', u: 'unset' };

/**
 * The consent state of cookie `lw_consent` (`a:<g|d|u>,d:<g|d|u>`, analytics then ads) of a
 * request. Undefined when the request has no such cookie or the value has another form.
 */
export function consentOf(request: CookieSource | undefined): ConsentState | undefined {
  const m = /^a:([gdu]),d:([gdu])$/.exec(requestCookie(request, CONSENT_COOKIE) ?? '');
  if (!m) return undefined;
  return { analytics: LETTER[m[1] as string] as ConsentValue, ads: LETTER[m[2] as string] as ConsentValue };
}
