// The optional peer `queue` of config. It loads through `optionalPeer` with a variable specifier,
// and the interface lists only the members that config calls, so a project without `queue`
// type-checks the config sources. `tests/unit/services/peers.test.mts` assigns the real module.
import type { Db } from '@launchwrighthq/db';
import { optionalPeer, type QueuePeer, type Token } from '@launchwrighthq/kernel';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The fields of an `OutboxEvent` of `queue` that config sets. */
export interface PeerOutboxEvent {
  name: string;
  payload: unknown;
  /** The tenant of the event. Null for a system event. */
  tenantId: string | null;
  actor?: { type: 'admin'; id: string | null };
}

/** The members of `@launchwrighthq/queue` that config reads. */
export interface ConfigQueuePeer extends QueuePeer {
  readonly OUTBOX: Token<unknown>;
  /** Writes one event row in `tx` and gives its id. */
  writeOutbox(tx: Db, event: PeerOutboxEvent): Promise<string>;
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<ConfigQueuePeer | undefined> {
  return optionalPeer<ConfigQueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}
