// The preview token of a landing page: `<landing id>.<generation>.<variant>.<expiry seconds>.<mac>`.
// It holds no state: the HMAC-SHA256 of its kind and its fields under the key of the app signs it,
// so any replica checks it and nothing needs a row.
//
// The hold of a door: an address or a start payload carries it in the shape of a UUID, so it holds
// the first half of the hold id and 60 bits of an HMAC. The visitor id of the hold row is the key:
// the hold id alone, which a page and an error show, makes no door value.
import { hmacHex, safeEqual } from '@launchwrighthq/kernel/crypto';

const KIND = 'partners.landing-preview';
/** How long a preview link works. */
export const PREVIEW_TTL_MS = 30 * 60_000;
const TOKEN = /^([0-9a-f-]{36})\.(\d{1,6})\.([a-z])\.(\d{1,12})\.([0-9a-f]{64})$/;

export interface PreviewTarget {
  landingId: string;
  generation: number;
  variant: string;
}

const macOf = (key: string, t: PreviewTarget, exp: number): string => hmacHex(key, `${KIND}|${t.landingId}|${t.generation}|${t.variant}|${exp}`);

/** A token for one generation and variant of a landing, and the time it stops working. */
export function signPreview(key: string, t: PreviewTarget, nowMs: number): { token: string; expiresAt: Date } {
  const exp = Math.floor((nowMs + PREVIEW_TTL_MS) / 1000);
  return { token: `${t.landingId}.${t.generation}.${t.variant}.${exp}.${macOf(key, t, exp)}`, expiresAt: new Date(exp * 1000) };
}

/** The landing, generation and variant that a token names, or null: malformed, expired, or a wrong mac. */
export function verifyPreview(key: string, token: string, nowMs: number): PreviewTarget | null {
  const m = TOKEN.exec(token);
  if (m === null) return null;
  const [, landingId = '', generation = '', variant = '', exp = '', mac = ''] = m;
  const target = { landingId, generation: Number(generation), variant };
  if (Number(exp) * 1000 <= nowMs) return null;
  return safeEqual(mac, macOf(key, target, Number(exp))) ? target : null;
}

/** What a door value is made of: the id of a hold and the visitor who holds it. */
export interface SignedHold {
  id: string;
  visitorId: string;
}

const HOLD_KIND = 'partners.landing-hold';
/** The first 16 hex digits of a UUID with their dashes. */
const halfOf = (id: string): string => id.slice(0, 18);

/** The value that the doors of a page carry for a hold: the first half of its id, then the MAC. */
export function signHold(hold: SignedHold): string {
  const mac = hmacHex(hold.visitorId, `${HOLD_KIND}|${hold.id}`);
  return `${halfOf(hold.id)}-8${mac.slice(0, 3)}-${mac.slice(3, 15)}`;
}

/** True when `value` is the door value of the hold. */
export const verifyHold = (value: string, hold: SignedHold): boolean => safeEqual(value, signHold(hold));

/** The lowest and the highest hold id that a door value can name. */
export const holdIdRange = (value: string): [string, string] => [`${halfOf(value)}-0000-000000000000`, `${halfOf(value)}-ffff-ffffffffffff`];
