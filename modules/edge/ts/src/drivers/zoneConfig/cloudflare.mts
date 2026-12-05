import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState, Json } from '../../services/state.mts';
import { ZONE_CONFIG_SPEC_VERSION, type ZoneConfigDriver, type ZoneConfigSettings } from './contract.mts';

/** Cloudflare zone settings of the zone (`zoneId`), by setting id, for example `always_use_https`. */
export class CloudflareZoneConfigDriver extends EdgeBaseDriver<ZoneConfigSettings> implements ZoneConfigDriver {
  private readonly api: CloudflareApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'zoneConfig', ZONE_CONFIG_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'zoneConfig');
    this.api.zone();
  }

  async read(s: ZoneConfigSettings): Promise<EdgeState> {
    const list = await this.api.call<Array<{ id: string; value: Json }>>('GET', `/zones/${this.api.zone()}/settings`);
    const out: EdgeState = {};
    for (const item of list) if (Object.hasOwn(s.settings, item.id)) out[`setting ${item.id}`] = item.value;
    return out;
  }

  async apply(_s: ZoneConfigSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    await this.api.call('PATCH', `/zones/${this.api.zone()}/settings`, { items: changes.map((c) => ({ id: keyName(c.key, 'setting'), value: c.to })) });
  }
}
