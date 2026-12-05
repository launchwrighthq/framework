import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState, Json } from '../../services/state.mts';

/** The version of the `zoneConfig` driver interface. A breaking change bumps it. */
export const ZONE_CONFIG_SPEC_VERSION = '1';

/**
 * `[zoneConfig]` settings: provider settings by their own names. Cloudflare uses zone setting ids
 * (`always_use_https`), Fastly uses service settings (`general.default_ttl`), Bunny uses pull zone
 * fields (`CacheControlMaxAgeOverride`). A setting that the file does not name is left as it is.
 */
export const zoneConfigSettings = z.strictObject({
  settings: z.record(z.string().min(1), z.json()).refine((s) => Object.keys(s).length > 0, { message: 'name at least one setting' }),
});
export type ZoneConfigSettings = z.infer<typeof zoneConfigSettings>;

export function zoneConfigState(s: ZoneConfigSettings): EdgeState {
  return Object.fromEntries(Object.entries(s.settings).map(([k, v]) => [`setting ${k}`, v as Json]));
}

/** The settings of a zone, service or pull zone as desired state. */
export type ZoneConfigDriver = EdgeDriver<ZoneConfigSettings>;
