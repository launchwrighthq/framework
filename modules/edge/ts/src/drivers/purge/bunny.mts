import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { PURGE_SPEC_VERSION, type PurgeDriver, type PurgeSettings, type PurgeTarget } from './contract.mts';

/**
 * Bunny purge. A URL goes to `POST /purge?url=` (one call per URL). A tag goes to
 * `POST /pullzone/{id}/purgeCache` with `CacheTag` (one call per tag; the origin sets the tag with
 * the `CDN-Tag` header). Everything is `purgeCache` without a body.
 */
export class BunnyPurgeDriver extends EdgeBaseDriver<PurgeSettings> implements PurgeDriver {
  private readonly api: BunnyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'purge', PURGE_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'purge');
    this.api.apiKey();
    this.api.pullZone();
  }

  async read(_s: PurgeSettings): Promise<EdgeState> {
    return {};
  }

  async apply(_s: PurgeSettings, _changes: readonly EdgeChange[]): Promise<void> {
    // Purge has no desired state.
  }

  async purge(target: PurgeTarget): Promise<void> {
    if ('urls' in target) {
      for (const url of target.urls) await this.api.call('POST', `/purge?${new URLSearchParams({ url, async: 'false' })}`);
    } else if ('tags' in target) {
      for (const tag of target.tags) await this.api.call('POST', `/pullzone/${this.api.pullZone()}/purgeCache`, { CacheTag: tag });
    } else {
      await this.api.call('POST', `/pullzone/${this.api.pullZone()}/purgeCache`);
    }
  }
}
