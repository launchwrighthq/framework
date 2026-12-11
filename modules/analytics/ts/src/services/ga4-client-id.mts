// The signed client id cookie `lw_cid` of server mode: `<client id>.<signature>`. Only a client id
// that the collect route set earlier opens a cache session, so a request with a made-up id or no
// cookie never writes a cache key.
import { createHmac, randomInt } from 'node:crypto';
import { safeEqual } from '@launchwrighthq/kernel';
import { isClientId } from './ga4-cookies.mts';

const SIGNED = /^(\d{1,20}\.\d{1,20})\.([A-Za-z0-9_-]{43})$/;
const KEY_LABEL = 'launchwright analytics lw_cid';

/** The signing key of `lw_cid`, derived from the API secret of a sending tag. Undefined with no secret. */
export function clientIdKey(secrets: readonly string[]): Buffer | undefined {
  const [secret] = [...secrets].sort();
  return secret === undefined ? undefined : createHmac('sha256', secret).update(KEY_LABEL, 'utf8').digest();
}

function signature(clientId: string, key: Buffer): string {
  return createHmac('sha256', key).update(clientId, 'utf8').digest('base64url');
}

/** The `lw_cid` value of `clientId`: the id, a dot and its signature. */
export function signClientId(clientId: string, key: Buffer): string {
  return `${clientId}.${signature(clientId, key)}`;
}

/** The client id of a `lw_cid` value whose signature matches `key`. Undefined for an unsigned or a bad value. */
export function verifiedClientId(value: string | undefined, key: Buffer | undefined): string | undefined {
  const m = SIGNED.exec(value ?? '');
  if (m === null || key === undefined) return undefined;
  const [, clientId, sig] = m as unknown as [string, string, string];
  return safeEqual(sig, signature(clientId, key)) ? clientId : undefined;
}

/** A new client id in the `_ga` form: 10 random digits, a dot, the Unix seconds. */
export function mintClientId(nowMs: number): string {
  return `${randomInt(1_000_000_000, 10_000_000_000)}.${Math.floor(nowMs / 1000)}`;
}

/** The Unix seconds of a client id: the part after the dot, which `mintClientId` and `_ga` set at the first visit. */
export function clientIdSeconds(clientId: string): number | undefined {
  if (!isClientId(clientId)) return undefined;
  const seconds = Number(clientId.slice(clientId.indexOf('.') + 1));
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}
