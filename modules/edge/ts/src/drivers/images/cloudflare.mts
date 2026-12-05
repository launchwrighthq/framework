import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { type ImageOptions, IMAGES_SPEC_VERSION, type ImagesDriver, type ImagesSettings } from './contract.mts';

/**
 * Cloudflare image transformations: the zone setting `image_resizing` of the zone (`zoneId`), and
 * URLs of the form `/cdn-cgi/image/<options>/<path>` on the same host.
 */
export class CloudflareImagesDriver extends EdgeBaseDriver<ImagesSettings> implements ImagesDriver {
  private readonly api: CloudflareApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'images', IMAGES_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'images');
    this.api.zone();
  }

  async read(_s: ImagesSettings): Promise<EdgeState> {
    const setting = await this.api.call<{ value: string }>('GET', `/zones/${this.api.zone()}/settings/image_resizing`);
    return { resizing: setting.value === 'off' ? 'off' : 'on' };
  }

  async apply(s: ImagesSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    await this.api.call('PATCH', `/zones/${this.api.zone()}/settings/image_resizing`, { value: s.enabled ? 'on' : 'off' });
  }

  url(src: string, opts: ImageOptions): string {
    const u = new URL(src);
    const parts = [`width=${opts.width}`];
    if (opts.quality !== undefined) parts.push(`quality=${opts.quality}`);
    if (opts.format !== undefined) parts.push(`format=${opts.format}`);
    return `${u.origin}/cdn-cgi/image/${parts.join(',')}${u.pathname}${u.search}`;
  }
}
