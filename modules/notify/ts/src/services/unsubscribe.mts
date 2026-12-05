// The signed unsubscribe token of a notification type. The token holds the
// user, the tenant and the type, and an HMAC under `notify.unsubscribe.secret`. No row is stored.
import { createHmac } from 'node:crypto';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';

/** What an unsubscribe token names. */
export interface UnsubscribeClaim {
  userId: string;
  tenantId: string | null;
  type: string;
}

function sign(secret: string, body: string): string {
  return createHmac('sha256', secret).update(`notify.unsubscribe:${body}`).digest('base64url');
}

/** The token of a claim: `<base64url JSON>.<base64url HMAC>`. */
export function unsubscribeToken(secret: string, claim: UnsubscribeClaim): string {
  const body = Buffer.from(JSON.stringify({ u: claim.userId, t: claim.tenantId, y: claim.type }), 'utf8').toString('base64url');
  return `${body}.${sign(secret, body)}`;
}

/** The claim of a token, or null for a token with a bad shape or a bad signature. The compare runs in constant time. */
export function readUnsubscribeToken(secret: string, token: string): UnsubscribeClaim | null {
  const [body, mac, extra] = token.split('.');
  if (body === undefined || mac === undefined || extra !== undefined || body === '' || !safeEqual(mac, sign(secret, body))) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch (cause) {
    // A signed body is JSON the server wrote, so a parse failure is a server fault.
    throw new LaunchwrightError('notify.unsubscribe.token', 'A signed unsubscribe token holds no JSON.', { cause });
  }
  const v = value as { u?: unknown; t?: unknown; y?: unknown };
  if (typeof v.u !== 'string' || typeof v.y !== 'string' || (v.t !== null && typeof v.t !== 'string')) return null;
  return { userId: v.u, tenantId: v.t, type: v.y };
}
