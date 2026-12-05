import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `kv` driver interface. A breaking change bumps it. */
export const KV_SPEC_VERSION = '1';

/** `[kv]` settings: the namespace (Cloudflare) or store (Fastly) that must exist. */
export const kvSettings = z.strictObject({
  namespace: z.string().min(1).max(255),
});
export type KvSettings = z.infer<typeof kvSettings>;

export function kvState(s: KvSettings): EdgeState {
  return { [`namespace ${s.namespace}`]: 'present' };
}

export interface KvPutOptions {
  /** The life of the value in seconds. Cloudflare needs at least 60. */
  ttl?: number;
}

/**
 * A key-value store at the edge. The value calls use the namespace or store that the driver config
 * names (`namespaceId` on Cloudflare, `storeId` on Fastly).
 */
export interface KvDriver extends EdgeDriver<KvSettings> {
  /** The value, or null when the key does not exist. */
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: KvPutOptions): Promise<void>;
  /** Deletes the key. A missing key is not an error. */
  delete(key: string): Promise<void>;
}
