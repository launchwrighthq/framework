import type { Driver } from '@launchwrighthq/kernel';

/** The version of the `store` driver interface. A breaking change bumps it. */
export const STORE_SPEC_VERSION = '1';

/**
 * The optional abilities of a secret store.
 * - `write`: the store has `set`.
 * - `list`: the store has `list`.
 * - `writeOnly`: the store never returns a value, so `get` returns undefined for every key
 *   (GitHub Actions secrets). `lw env push` then sends every key.
 */
export const STORE_CAPABILITIES = ['write', 'list', 'writeOnly'] as const;
export type StoreCapability = (typeof STORE_CAPABILITIES)[number];

/**
 * A secret store. `get` is the core. A driver with the capability `write` has `set`.
 * A driver with the capability `list` has `list`. A driver never logs or prints a value, and an
 * error message names the key, never the value.
 */
export interface SecretsDriver extends Driver {
  /** The value of `key`, or undefined when the store has no such key. */
  get(key: string): Promise<string | undefined>;
  /** Creates or replaces `key`. Present only with the capability `write`. */
  set?(key: string, value: string): Promise<void>;
  /** The keys that start with `prefix`, sorted. Present only with the capability `list`. */
  list?(prefix: string): Promise<string[]>;
}
