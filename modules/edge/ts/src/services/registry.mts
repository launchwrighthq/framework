// The built-in drivers per provider. A provider registers a factory only for a capability that it
// supports. `EdgeManager.capability()` names the providers that support a capability
// when the chosen one has no factory.
import type { Capability } from './capabilities.mts';
import type { EdgeDriverFactory } from './driver.mts';
import { bunnyDrivers } from './bunny-drivers.mts';
import { cloudflareDrivers } from './cloudflare-drivers.mts';
import { fakeDrivers } from './fake-drivers.mts';
import { fastlyDrivers } from './fastly-drivers.mts';

/** The driver factories of one provider, by capability. */
export type ProviderDrivers = Partial<Record<Capability, EdgeDriverFactory>>;

/** The built-in providers and their drivers. */
export function builtinDrivers(): Record<string, ProviderDrivers> {
  return { cloudflare: cloudflareDrivers, fastly: fastlyDrivers, bunny: bunnyDrivers, fake: fakeDrivers };
}
