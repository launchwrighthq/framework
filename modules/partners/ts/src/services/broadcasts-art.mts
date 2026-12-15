// The picture of a broadcast that a partner uploads in the composer. The app binds
// `PARTNER_BROADCAST_ART` over a driver of `storage` (an optional peer of `partners`); without it,
// the upload route answers 409 `partners.broadcast.no_storage` and the composer keeps the picture
// address and the art sources of the product. The draft stores the public address of the upload.
import { LaunchwrightError, token } from '@launchwrighthq/kernel';

/** A picture that Telegram and web push both take: JPEG, PNG or WebP, 5 MB at most. */
export const BROADCAST_ART = { maxBytes: 5 * 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], uploadTtlS: 900 } as const;

/** The storage key prefix of the broadcast pictures of one partner. */
export const broadcastArtPrefix = (partnerId: string): string => `partners/${partnerId}/broadcast-art/`;

/** The part of a `storage` driver that the upload calls, and the public address of a key. */
export interface BroadcastArtStore {
  presign(key: string, opts: { method: 'PUT'; expiresIn: number; contentType?: string }): Promise<string>;
  /** The address where Telegram and the browser read the object of `key`, with no credentials. */
  publicUrl(key: string): string;
}

/** The store of the composer uploads. The app binds it; see `storageBroadcastArt`. */
export const PARTNER_BROADCAST_ART = token<BroadcastArtStore>('partners.broadcast-art');

/**
 * A broadcast art store over a `storage` driver whose bucket a public host serves, such as a CDN:
 * `publicBase` + the key is the address of an object.
 */
export function storageBroadcastArt(driver: Pick<BroadcastArtStore, 'presign'>, opts: { publicBase: string }): BroadcastArtStore {
  if (!opts.publicBase.startsWith('https://')) {
    throw new LaunchwrightError('partners.broadcast.art_base', `The public base of the broadcast pictures is an https address, not "${opts.publicBase}".`, { context: { publicBase: opts.publicBase } });
  }
  const base = opts.publicBase.replace(/\/+$/, '');
  return {
    presign: (key, o) => driver.presign(key, o),
    publicUrl: (key) => `${base}/${key}`,
  };
}
