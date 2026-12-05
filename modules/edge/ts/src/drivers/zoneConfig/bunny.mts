import { LaunchwrightError } from '@launchwrighthq/kernel';
import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import type { EdgeChange, EdgeState, Json } from '../../services/state.mts';
import { ZONE_CONFIG_SPEC_VERSION, type ZoneConfigDriver, type ZoneConfigSettings } from './contract.mts';

/** Pull zone fields that hold a secret. The plan prints values, so these are refused. */
const SECRET_FIELD = /key|password|token|secret|certificate/i;

/**
 * The fields of the pull zone `pullZoneId` by their API names (for example
 * `CacheControlMaxAgeOverride`). `apply` posts only the changed fields. A field name that holds a
 * secret, such as `ZoneSecurityKey`, is refused with `edge.zoneConfig.secret`.
 */
export class BunnyZoneConfigDriver extends EdgeBaseDriver<ZoneConfigSettings> implements ZoneConfigDriver {
  private readonly api: BunnyApi;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'zoneConfig', ZONE_CONFIG_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'zoneConfig');
    this.api.apiKey();
    this.api.pullZone();
  }

  private check(s: ZoneConfigSettings): void {
    const secret = Object.keys(s.settings).filter((k) => SECRET_FIELD.test(k));
    if (secret.length > 0) {
      throw new LaunchwrightError('edge.zoneConfig.secret', `The Bunny zoneConfig cannot manage the secret fields ${secret.join(', ')}`, { context: { fields: secret } });
    }
  }

  async read(s: ZoneConfigSettings): Promise<EdgeState> {
    this.check(s);
    const zone = await this.api.pullZoneModel();
    const out: EdgeState = {};
    for (const k of Object.keys(s.settings)) {
      if (Object.hasOwn(zone, k) && zone[k] !== undefined) out[`setting ${k}`] = zone[k] as Json;
    }
    return out;
  }

  async apply(s: ZoneConfigSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    this.check(s);
    const body = Object.fromEntries(changes.map((c) => [keyName(c.key, 'setting'), c.to]));
    await this.api.call('POST', `/pullzone/${this.api.pullZone()}`, body);
  }
}
