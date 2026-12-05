import { token } from '@launchwrighthq/kernel';
import type { ProxyPool } from './services/pool.mts';

/** The exit pool: profiles, tasks, assignments, bans, the sync and the circuit breaker. */
export const PROXY = token<ProxyPool>('proxy');
