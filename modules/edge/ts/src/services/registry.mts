// The built-in drivers per provider. A provider registers a factory only for a capability that it
// supports. `EdgeManager.capability()` names the providers that support a capability
// when the chosen one has no factory.
import type { Capability } from './capabilities.mts';
import type { EdgeDriverFactory } from './driver.mts';
import { bunnyDrivers, bunnyOptionKeys } from './bunny-drivers.mts';
import { cloudflareDrivers, cloudflareOptionKeys } from './cloudflare-drivers.mts';
import { fakeDrivers } from './fake-drivers.mts';
import { fastlyDrivers, fastlyOptionKeys } from './fastly-drivers.mts';

/** The driver factories of one provider, by capability. */
export type ProviderDrivers = Partial<Record<Capability, EdgeDriverFactory>>;

/** The built-in providers and their drivers. */
export function builtinDrivers(): Record<string, ProviderDrivers> {
  return { cloudflare: cloudflareDrivers, fastly: fastlyDrivers, bunny: bunnyDrivers, fake: fakeDrivers };
}

/**
 * The driver keys that the `options` of a stack file (`deploy/edge/*.toml`) may set, per built-in
 * provider: resource ids and settings without a secret. The `fake` provider takes the keys of all.
 * Credentials (`apiToken`, `apiKey`, `securityKey`, `signingKey`, `videoApiKey`, object storage
 * keys), endpoints (`apiBase`, `videoBase`, `streamHost`, `videoCdnHost`) and the `signedUrl` table
 * come only from config section `edge`.
 */
export function builtinOptionKeys(): Record<string, readonly string[]> {
  const fake = [...cloudflareOptionKeys, ...fastlyOptionKeys, ...bunnyOptionKeys];
  return { cloudflare: cloudflareOptionKeys, fastly: fastlyOptionKeys, bunny: bunnyOptionKeys, fake };
}
