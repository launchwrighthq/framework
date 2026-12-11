import type { AnalyticsPeer } from './peers.mts';
import type { QueuePeer } from '@launchwrighthq/kernel';

/** Imports `@launchwrighthq/analytics`. Rejects when it is not installed. */
export function importAnalytics(): Promise<AnalyticsPeer>;

/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<QueuePeer>;
