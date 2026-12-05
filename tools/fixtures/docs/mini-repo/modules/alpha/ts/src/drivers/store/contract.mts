import type { Driver } from '@launchwrighthq/kernel';

/** The version of the StoreDriver interface. A breaking change bumps it. */
export const STORE_SPEC_VERSION = '2';

/**
 * A key-value store of the alpha module. It keeps small values by key.
 * - `ttl`: an entry expires after `ttlMs`.
 * - `scan`: the store lists keys by prefix.
 */
export type StoreCapability = 'ttl' | 'scan';

/** The driver of a key-value store. It reads and writes small values by key. */
export interface StoreDriver extends Driver {
  get(key: string): Promise<string | null>;
}
