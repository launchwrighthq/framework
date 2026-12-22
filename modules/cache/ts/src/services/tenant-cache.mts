// The view of the cache that keeps the keys of each tenant apart.
import { requireTenant } from '@launchwrighthq/db';
import type { CacheManager } from './manager.mts';

/** The key operations of `CacheManager`. */
export type CacheOperations = Pick<CacheManager, 'get' | 'set' | 'del' | 'delPrefix' | 'incr' | 'wrap'>;

/**
 * A view of `cache` that stores key `k` as `tenant:<ambient tenant>:k`. A call without an ambient
 * tenant throws `db.tenant.missing`. `delPrefix('')` removes every key of the tenant in this view,
 * and no other key.
 */
export function tenantCache(cache: CacheOperations): CacheOperations {
  const own = (key: string): string => `tenant:${requireTenant()}:${key}`;
  return {
    get: async <T,>(key: string) => cache.get<T>(own(key)),
    set: async (key, value, ttlMs) => cache.set(own(key), value, ttlMs),
    del: async (key) => cache.del(own(key)),
    delPrefix: async (prefix) => cache.delPrefix(own(prefix)),
    incr: async (key, by, ttlMs) => cache.incr(own(key), by, ttlMs),
    wrap: async (key, ttlMs, fn) => cache.wrap(own(key), ttlMs, fn),
  };
}
