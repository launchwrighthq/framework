import type { ModalsPeer } from './peers.mts';
import type { QueuePeer } from '@launchwrighthq/kernel';

/** Imports `@launchwrighthq/modals`. Rejects when it is not installed. */
export function importModals(): Promise<ModalsPeer>;

/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<QueuePeer>;
