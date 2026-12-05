// The `signedUrl` driver of Cloudflare and Fastly: framework code.
import { z } from '@launchwrighthq/kernel';
import { refuseDirectoryScope, SIGNED_URL_SPEC_VERSION, type SignedUrlDriver, type SignedUrlSettings, type SignOptions } from '../drivers/signedUrl/contract.mts';
import { EdgeBaseDriver } from './driver.mts';
import { checkSignedUrl, signUrl } from './signed-url.mts';
import type { EdgeChange, EdgeState } from './state.mts';

const config = z.looseObject({
  /** The HMAC key that the signer and the edge app share. At least 32 characters. */
  signingKey: z.string().min(32),
});

/**
 * Signed URLs where the provider has no turnkey product: the signer and the edge app share the
 * token of `signed-url.mts`. The provider has nothing to set, so `read` reports the check as on and
 * `apply` writes nothing.
 */
export class FrameworkSignedUrlDriver extends EdgeBaseDriver<SignedUrlSettings> implements SignedUrlDriver {
  private readonly key: string;

  constructor(provider: string, cfg: Record<string, unknown>) {
    super(provider, 'signedUrl', SIGNED_URL_SPEC_VERSION);
    this.key = config.parse(cfg).signingKey;
  }

  async read(_s: SignedUrlSettings): Promise<EdgeState> {
    return { verification: 'on' };
  }

  async apply(_s: SignedUrlSettings, _changes: readonly EdgeChange[]): Promise<void> {
    // The edge app checks the token. The provider has no setting to write.
  }

  async sign(url: string, opts: SignOptions): Promise<string> {
    refuseDirectoryScope(this.provider, opts);
    return signUrl(url, this.key, opts.expiresAt);
  }

  async verify(url: string, now?: number): Promise<boolean> {
    return (await checkSignedUrl(url, this.key, now)).ok;
  }
}
