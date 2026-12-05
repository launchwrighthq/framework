import { token } from '@launchwrighthq/kernel';
import type { RateLimiter } from './services/limiter.mts';
import type { Quotas } from './services/quotas.mts';
import type { RateStoreManager } from './services/stores.mts';

/** The named policies. The provider also binds it as `RATE_POLICIES` of `http`. */
export const RATELIMIT = token<RateLimiter>('ratelimit');

/** The rate stores (driver kind `store`). */
export const RATE_STORES = token<RateStoreManager>('ratelimit.stores');

/** The daily quotas of `ratelimit.quotas` (bound when the config holds a quota). */
export const QUOTAS = token<Quotas>('ratelimit.quotas');
