import type { EdgeDeps } from '../../services/driver.mts';
import { FrameworkSignedUrlDriver } from '../../services/signed-url-driver.mts';

/** Fastly signed URLs: the framework token (config `signingKey`), checked by the edge app on Compute. */
export class FastlySignedUrlDriver extends FrameworkSignedUrlDriver {
  constructor(cfg: Record<string, unknown>, _deps?: EdgeDeps) {
    super('fastly', cfg);
  }
}
