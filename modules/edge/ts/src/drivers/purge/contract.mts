import { z } from '@launchwrighthq/kernel';
import type { EdgeDriver } from '../../services/driver.mts';
import type { EdgeState } from '../../services/state.mts';

/** The version of the `purge` driver interface. A breaking change bumps it. */
export const PURGE_SPEC_VERSION = '1';

/** `[purge]` settings. Purge has no desired state; the section only picks the provider. */
export const purgeSettings = z.strictObject({});
export type PurgeSettings = z.infer<typeof purgeSettings>;

export function purgeState(_s: PurgeSettings): EdgeState {
  return {};
}

/** What to purge: absolute URLs, cache tags (surrogate keys, `CDN-Tag`), or everything. */
export type PurgeTarget = { urls: string[] } | { tags: string[] } | { all: true };

/** Removes cached objects from the CDN. */
export interface PurgeDriver extends EdgeDriver<PurgeSettings> {
  purge(target: PurgeTarget): Promise<void>;
}

/** The kind of a purge target, for log lines and errors. */
export function purgeKind(target: PurgeTarget): 'urls' | 'tags' | 'all' {
  return 'urls' in target ? 'urls' : 'tags' in target ? 'tags' : 'all';
}
