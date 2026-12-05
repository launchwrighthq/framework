import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `signedUrl` driver interface. A breaking change bumps it. */
export const SIGNED_URL_SPEC_VERSION = '1';

/** `[signedUrl]` settings. There are none: the state says that signed URLs are checked. */
export const signedUrlSettings = z.strictObject({});
export type SignedUrlSettings = z.infer<typeof signedUrlSettings>;

/**
 * `verification` is `on` when a URL without a valid token is refused. On Cloudflare and Fastly the
 * edge app checks the token (framework code), so the provider has nothing to set.
 */
export function signedUrlState(_s: SignedUrlSettings): EdgeState {
  return { verification: 'on' };
}

export interface SignOptions {
  /** The end of validity, in Unix seconds. */
  expiresAt: number;
  /**
   * `file` (default) covers the one file. `directory` covers every file in the folder of the URL,
   * so an HLS player can fetch the segments that a manifest names by relative path. Only the
   * Bunny driver has it; another driver throws `edge.signedUrl.scope`.
   */
  scope?: 'file' | 'directory';
}

/** Throws `edge.signedUrl.scope` for a directory token on a driver without one. */
export function refuseDirectoryScope(provider: string, opts: SignOptions): void {
  if (opts.scope === 'directory') {
    throw new LaunchwrightError('edge.signedUrl.scope', `The ${provider} signedUrl driver signs one file only. Use the bunny driver for a directory token.`, {
      context: { provider, scope: opts.scope },
    });
  }
}

/** Signs URLs that the edge refuses without a valid token. */
export interface SignedUrlDriver extends EdgeDriver<SignedUrlSettings> {
  /** The absolute URL with its token. `url` is absolute and has no token. */
  sign(url: string, opts: SignOptions): Promise<string>;
  /** True when the token of `url` is valid at `now` (Unix seconds, default the clock). */
  verify(url: string, now?: number): Promise<boolean>;
}
