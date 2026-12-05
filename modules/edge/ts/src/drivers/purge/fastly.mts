import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { PURGE_SPEC_VERSION, type PurgeDriver, type PurgeSettings, type PurgeTarget } from './contract.mts';

/** The largest number of surrogate keys in one Fastly purge request. */
const KEYS_PER_REQUEST = 256;

/**
 * Fastly purge: `POST /purge/{url}` per URL, `POST /service/{id}/purge` with the `Surrogate-Key`
 * header for tags (up to 256 per request), and `POST /service/{id}/purge_all`.
 */
export class FastlyPurgeDriver extends EdgeBaseDriver<PurgeSettings> implements PurgeDriver {
  private readonly api: FastlyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'purge', PURGE_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'purge');
    this.api.service();
  }

  async read(_s: PurgeSettings): Promise<EdgeState> {
    return {};
  }

  async apply(_s: PurgeSettings, _changes: readonly EdgeChange[]): Promise<void> {
    // Purge has no desired state.
  }

  async purge(target: PurgeTarget): Promise<void> {
    if ('urls' in target) {
      for (const url of target.urls) await this.api.call('POST', `/purge/${url.replace(/^https?:\/\//, '')}`);
      return;
    }
    if ('tags' in target) {
      for (let i = 0; i < target.tags.length; i += KEYS_PER_REQUEST) {
        const keys = target.tags.slice(i, i + KEYS_PER_REQUEST).join(' ');
        await this.api.call('POST', `/service/${this.api.service()}/purge`, { headers: { 'surrogate-key': keys } });
      }
      return;
    }
    await this.api.call('POST', `/service/${this.api.service()}/purge_all`);
  }
}
