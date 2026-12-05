import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState, Json } from '../../services/state.mts';
import { ZONE_CONFIG_SPEC_VERSION, type ZoneConfigDriver, type ZoneConfigSettings } from './contract.mts';

/**
 * Fastly service settings (`general.default_ttl`, `general.default_host`, `general.stale_if_error`,
 * `general.stale_if_error_ttl`) of the active version of `serviceId`. A write clones the active
 * version, sets the changed settings and activates the clone.
 */
export class FastlyZoneConfigDriver extends EdgeBaseDriver<ZoneConfigSettings> implements ZoneConfigDriver {
  private readonly api: FastlyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'zoneConfig', ZONE_CONFIG_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'zoneConfig');
    this.api.service();
  }

  async read(s: ZoneConfigSettings): Promise<EdgeState> {
    const v = this.api.versionPath(await this.api.activeVersion());
    const current = await this.api.call<Record<string, Json>>('GET', `${v}/settings`);
    const out: EdgeState = {};
    for (const key of Object.keys(s.settings)) if (Object.hasOwn(current, key)) out[`setting ${key}`] = current[key] as Json;
    return out;
  }

  async apply(_s: ZoneConfigSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const form = Object.fromEntries(changes.map((c) => [keyName(c.key, 'setting'), typeof c.to === 'object' && c.to !== null ? JSON.stringify(c.to) : String(c.to)]));
    await this.api.editVersion(async (n) => {
      await this.api.call('PUT', `${this.api.versionPath(n)}/settings`, { form });
    });
  }
}
