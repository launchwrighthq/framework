import { BunnyApi, type BunnyPullZone, originHost } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { CDN_SPEC_VERSION, type CdnDriver, type CdnSettings, publicUrl } from './contract.mts';

/**
 * Bunny CDN: the pull zone of the config (`pullZoneId`). The public host is a hostname of the
 * pull zone, and the origin is its `OriginUrl` over HTTPS. A new hostname gets its free
 * certificate through the `customHostnames` driver.
 */
export class BunnyCdnDriver extends EdgeBaseDriver<CdnSettings> implements CdnDriver {
  private readonly api: BunnyApi;
  private zone: BunnyPullZone | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'cdn', CDN_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'cdn');
    this.api.apiKey();
    this.api.pullZone();
  }

  async read(s: CdnSettings): Promise<EdgeState> {
    const zone = await this.api.pullZoneModel();
    this.zone = zone;
    const has = (zone.Hostnames ?? []).some((h) => h.Value.toLowerCase() === s.host.toLowerCase());
    return has ? { [`host ${s.host}`]: { origin: originHost(zone.OriginUrl) } } : {};
  }

  async apply(s: CdnSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const zone = this.zone ?? (await this.api.pullZoneModel());
    if (originHost(zone.OriginUrl) !== s.origin) {
      await this.api.call('POST', `/pullzone/${this.api.pullZone()}`, { OriginUrl: `https://${s.origin}` });
    }
    for (const c of changes) {
      if (c.action === 'create') await this.api.call('POST', `/pullzone/${this.api.pullZone()}/addHostname`, { Hostname: keyName(c.key, 'host') });
    }
    this.zone = undefined;
  }

  publicUrl(settings: CdnSettings, key: string): string {
    return publicUrl(settings.host, key);
  }
}
