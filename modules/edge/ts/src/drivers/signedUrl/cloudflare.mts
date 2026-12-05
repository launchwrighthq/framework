import type { EdgeDeps } from '../../services/driver.mts';
import { FrameworkSignedUrlDriver } from '../../services/signed-url-driver.mts';

/** Cloudflare signed URLs: the framework token (config `signingKey`), checked by the edge app on Workers. */
export class CloudflareSignedUrlDriver extends FrameworkSignedUrlDriver {
  constructor(cfg: Record<string, unknown>, _deps?: EdgeDeps) {
    super('cloudflare', cfg);
  }
}
