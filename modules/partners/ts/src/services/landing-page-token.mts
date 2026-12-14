// The preview token of a landing page: `<landing id>.<generation>.<variant>.<expiry seconds>.<mac>`.
// It holds no state: the HMAC-SHA256 of its kind and its fields under the key of the app signs it,
// so any replica checks it and nothing needs a row.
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
