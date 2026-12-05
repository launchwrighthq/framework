import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { IMAGES_SPEC_VERSION, type ImageOptions, type ImagesDriver, type ImagesSettings, queryImageUrl } from './contract.mts';

interface OptimizerFields {
  OptimizerEnabled?: boolean;
  OptimizerEnableManipulationEngine?: boolean;
}

/**
 * Bunny Optimizer on the pull zone `pullZoneId`. Resizing is on when the Optimizer and its
 * Dynamic Image API (`OptimizerEnableManipulationEngine`) are on. The URL is the query form
 * `?width=W&quality=Q&format=F`; `auto` and `avif` leave the format to the Optimizer.
 */
export class BunnyImagesDriver extends EdgeBaseDriver<ImagesSettings> implements ImagesDriver {
  private readonly api: BunnyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'images', IMAGES_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'images');
    this.api.apiKey();
    this.api.pullZone();
  }

  async read(_s: ImagesSettings): Promise<EdgeState> {
    const zone = await this.api.call<OptimizerFields>('GET', `/pullzone/${this.api.pullZone()}`);
    return { resizing: zone.OptimizerEnabled === true && zone.OptimizerEnableManipulationEngine === true ? 'on' : 'off' };
  }

  async apply(s: ImagesSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const body = s.enabled ? { OptimizerEnabled: true, OptimizerEnableManipulationEngine: true } : { OptimizerEnableManipulationEngine: false };
    await this.api.call('POST', `/pullzone/${this.api.pullZone()}`, body);
  }

  url(src: string, opts: ImageOptions): string {
    return queryImageUrl(src, opts, (f) => (f === 'webp' || f === 'jpeg' ? f : undefined));
  }
}
