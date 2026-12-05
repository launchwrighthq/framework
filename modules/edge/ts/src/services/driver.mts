// The core that every edge capability driver shares.
import { BaseDriver, type Container, type Driver, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Capability } from './capabilities.mts';
import type { EdgeChange, EdgeState } from './state.mts';

/**
 * A driver of one capability for one provider. `read` and `apply` make the desired state of
 * `deploy/edge/*.toml` real; the capability kind adds its own calls (purge, sign, put).
 */
export interface EdgeDriver<S = unknown> extends Driver {
  /** The provider name, for example `cloudflare`. The kernel `name` has the same value. */
  readonly provider: string;
  readonly capability: Capability;
  /**
   * The provider's current value of each key of the desired state of `settings`. A resource that
   * the provider does not have is an absent key.
   */
  read(settings: S): Promise<EdgeState>;
  /** Writes the changes that `diffState(desired, await read(settings))` gave. No change writes nothing. */
  apply(settings: S, changes: readonly EdgeChange[]): Promise<void>;
}

/** What a driver factory gets besides its config. */
export interface EdgeDeps {
  /** The fetch of every provider call. Tests replace it with a replay of recorded responses. */
  fetch: typeof fetch;
  container?: Container;
}

export type EdgeDriverFactory = (cfg: Record<string, unknown>, deps: EdgeDeps) => EdgeDriver<never>;

/** The base class of the edge drivers: the kernel `BaseDriver` with the provider and the capability. */
export abstract class EdgeBaseDriver<S> extends BaseDriver implements EdgeDriver<S> {
  constructor(
    readonly provider: string,
    readonly capability: Capability,
    specVersion: string,
    capabilities: string[] = [],
  ) {
    super(provider, specVersion, capabilities);
  }

  abstract read(settings: S): Promise<EdgeState>;
  abstract apply(settings: S, changes: readonly EdgeChange[]): Promise<void>;
}

/** A required driver config key that is missing. The kernel turns `context.key` into a boot error key. */
export function missingKey(provider: string, capability: Capability, key: string): LaunchwrightError {
  return new LaunchwrightError('edge.config.missing', `The ${provider} ${capability} driver needs the config key "${key}"`, {
    context: { key, provider, capability },
  });
}

/** The value of a required string key of a driver config. */
export function requireKey(cfg: Record<string, unknown>, provider: string, capability: Capability, key: string): string {
  const value = cfg[key];
  if (typeof value === 'string' && value !== '') return value;
  if (typeof value === 'number') return String(value);
  throw missingKey(provider, capability, key);
}

/** The key of a desired-state entry without its prefix: `record A www` gives `A www` for prefix `record`. */
export function keyName(key: string, prefix: string): string {
  return key.startsWith(`${prefix} `) ? key.slice(prefix.length + 1) : key;
}
