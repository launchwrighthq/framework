import { LaunchwrightError } from '@launchwrighthq/kernel';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { IMAGES_SPEC_VERSION, type ImageOptions, type ImagesDriver, type ImagesSettings, queryImageUrl } from './contract.mts';

/**
 * Fastly Image Optimizer. The service (`serviceId`) answers its image optimizer default settings
 * only when Fastly has turned Image Optimizer on, so `read` gives `on` for an answer and `off`
 * for 400, 403 or 404. Fastly turns it on or off on request, so `apply` with a change throws
 * `edge.apply.manual`.
 */
export class FastlyImagesDriver extends EdgeBaseDriver<ImagesSettings> implements ImagesDriver {
  private readonly api: FastlyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'images', IMAGES_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'images');
    this.api.service();
  }

  async read(_s: ImagesSettings): Promise<EdgeState> {
    const v = this.api.versionPath(await this.api.activeVersion());
    const settings = await this.api.call<Record<string, unknown> | undefined>('GET', `${v}/image_optimizer_default_settings`, { allow: [400, 403, 404] });
    return { resizing: settings === undefined ? 'off' : 'on' };
  }

  async apply(s: ImagesSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    throw new LaunchwrightError(
      'edge.apply.manual',
      `Fastly turns Image Optimizer ${s.enabled ? 'on' : 'off'} on request. Ask Fastly support for service ${this.api.config.serviceId ?? ''}, then run lw edge plan again.`,
      { context: { provider: 'fastly', capability: 'images' } },
    );
  }

  url(src: string, opts: ImageOptions): string {
    return queryImageUrl(src, opts, (f) => (f === 'jpeg' ? 'jpg' : f));
  }
}
