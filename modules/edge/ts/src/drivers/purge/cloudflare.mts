import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { PURGE_SPEC_VERSION, type PurgeDriver, type PurgeSettings, type PurgeTarget } from './contract.mts';

/** Cloudflare Cache Purge: `POST /zones/{zone}/purge_cache` with `files`, `tags` or `purge_everything`. */
export class CloudflarePurgeDriver extends EdgeBaseDriver<PurgeSettings> implements PurgeDriver {
  private readonly api: CloudflareApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'purge', PURGE_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'purge');
    this.api.zone();
  }

  async read(_s: PurgeSettings): Promise<EdgeState> {
    return {};
  }

  async apply(_s: PurgeSettings, _changes: readonly EdgeChange[]): Promise<void> {
    // Purge has no desired state.
  }

  async purge(target: PurgeTarget): Promise<void> {
    const body = 'urls' in target ? { files: target.urls } : 'tags' in target ? { tags: target.tags } : { purge_everything: true };
    await this.api.call('POST', `/zones/${this.api.zone()}/purge_cache`, body);
  }
}
