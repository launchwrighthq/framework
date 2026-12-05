// The optional peer `queue` of cache. It loads through `optionalPeer` with a variable specifier, so
// neither `tsc` nor a client bundle resolves it, and the interface lists only the members that cache
// calls. `tests/unit/services/peers.test.mts` assigns the real module to it.
import type { Db } from '@launchwrighthq/db';
import { type Container, type Logger, optionalPeer, type Token, type z } from '@launchwrighthq/kernel';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The parts of a queue `JobContext` that the cache jobs read. */
export interface PeerJobContext {
  readonly container: Container;
  readonly log: Logger;
  readonly signal: AbortSignal;
}

/** A job of cache in the shape of `JobDef<void>` of `queue`. */
export interface PeerJobDef {
  kind: string;
  schema: z.ZodType<void>;
  maxAttempts?: number;
  handle(payload: void, ctx: PeerJobContext): Promise<unknown>;
}

/** The members of a queue `LeaderLock` that cache calls. */
export interface PeerLeaderLock {
  acquire(): Promise<boolean>;
  release(): Promise<void>;
}

/** The members of `@launchwrighthq/queue` that cache calls. */
export interface QueuePeer {
  readonly QUEUE: Token<unknown>;
  schedule(name: string, cron: string, def: PeerJobDef): () => void;
  leader(name: string, db: Db): PeerLeaderLock;
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<QueuePeer | undefined> {
  return optionalPeer<QueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}
