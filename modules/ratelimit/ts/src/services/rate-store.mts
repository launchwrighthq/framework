import type { RateHit, RateStore } from '@launchwrighthq/http';
import type { Step } from './algorithm.mts';
import type { RateStoreManager } from './stores.mts';

/** The key prefix of the windows of `RATE_STORE` in the default store. */
export const HTTP_RATE_PREFIX = 'http:';

/**
 * The `RATE_STORE` of `http` over the default store of the module, so `rateLimit()` and the inline
 * rates of `api` endpoints count where the policies count. A fixed window that never refuses: the
 * caller compares the count with its limit. `local` is true for a store without `shared`.
 */
export class DefaultStoreRates implements RateStore {
  constructor(private readonly stores: RateStoreManager) {}

  get local(): boolean {
    return !this.stores.driver().supports('shared');
  }

  async hit(key: string, windowMs: number, now: number): Promise<RateHit> {
    const step: Step = { algorithm: 'fixed-window', limit: Number.MAX_SAFE_INTEGER, windowMs, capacity: Number.MAX_SAFE_INTEGER, cost: 1 };
    const { state } = await this.stores.driver().take(`${HTTP_RATE_PREFIX}${key}`, step, now);
    return { count: state.count, resetAt: state.start + windowMs };
  }
}
