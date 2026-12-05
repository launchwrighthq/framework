import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `cdn` driver interface. A breaking change bumps it. */
export const CDN_SPEC_VERSION = '1';

const hostname = z.string().regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i, 'must be a hostname');

/** `[cdn]` settings: the public host and the origin host behind it. */
export const cdnSettings = z.strictObject({
  /** The public hostname of the CDN, for example `media.example.com`. */
  host: hostname,
  /** The origin hostname, without a scheme. The CDN fetches from it over HTTPS. */
  origin: hostname,
});
export type CdnSettings = z.infer<typeof cdnSettings>;

/** One key per public host: `host <host>` with its origin. */
export function cdnState(s: CdnSettings): EdgeState {
  return { [`host ${s.host}`]: { origin: s.origin } };
}

/** The public URL of a key on the CDN. The key is encoded segment by segment. */
export function publicUrl(host: string, key: string): string {
  const path = key.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  return `https://${host}/${path}`;
}

/** A pull CDN in front of an origin. */
export interface CdnDriver extends EdgeDriver<CdnSettings> {
  /** The public URL of `key` on the host of `settings`. */
  publicUrl(settings: CdnSettings, key: string): string;
}
