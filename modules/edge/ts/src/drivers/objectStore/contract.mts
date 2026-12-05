import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `objectStore` driver interface. A breaking change bumps it. */
export const OBJECT_STORE_SPEC_VERSION = '1';

/** `[objectStore]` settings: the buckets (R2, Fastly) or storage zones (Bunny) that must exist. */
export const objectStoreSettings = z.strictObject({
  buckets: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'must be 3 to 63 lower case letters, digits and dashes')).min(1),
});
export type ObjectStoreSettings = z.infer<typeof objectStoreSettings>;

export function objectStoreState(s: ObjectStoreSettings): EdgeState {
  return Object.fromEntries(s.buckets.map((b) => [`bucket ${b}`, 'present']));
}

/**
 * The config of a `storage` module driver for a bucket. It holds no credential: the project adds
 * the access keys (R2, Fastly) or the zone password (Bunny) from its env.
 */
export interface StorageDriverConfig {
  driver: 's3' | 'bunny';
  config: Record<string, string | boolean>;
}

/** Manages buckets. Object reads and writes go through the `storage` module. */
export interface ObjectStoreDriver extends EdgeDriver<ObjectStoreSettings> {
  storageConfig(bucket: string): StorageDriverConfig;
}
