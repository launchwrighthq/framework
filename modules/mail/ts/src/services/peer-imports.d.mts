import type { QueuePeer } from './peers.mts';

/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<QueuePeer>;
