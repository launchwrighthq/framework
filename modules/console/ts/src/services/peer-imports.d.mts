import type { QueuePackage } from './queue-actions.mts';

/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<QueuePackage>;
