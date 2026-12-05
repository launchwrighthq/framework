import { token } from '@launchwrighthq/kernel';
import type { ClaimFilter } from './services/claim.mts';
import type { ProxyPool } from './services/pool.mts';

/** The exit pool: profiles, tasks, assignments, bans, the sync and the circuit breaker. */
export const PROXY = token<ProxyPool>('proxy');
/** Which listed exits a holder may claim. `proxyProvider` binds `defaultClaimFilter`; a project binds or decorates its own. */
export const PROXY_CLAIM_FILTER = token<ClaimFilter>('proxy.claim-filter');
