// The optional `queue` peer of the llm store. It loads through `optionalPeer` with a variable
// specifier, and the interface lists only the members that llm calls.
import { type Container, type Logger, optionalPeer, type Token, type z } from '@launchwrighthq/kernel';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The parts of a queue `JobContext` that the llm jobs read. */
export interface PeerJobContext {
  readonly container: Container;
  readonly log: Logger;
}

/** A job of llm in the shape of `JobDef<void>` of `queue`. */
export interface PeerJobDef {
  kind: string;
  schema: z.ZodType<void>;
  maxAttempts?: number;
  handle(payload: void, ctx: PeerJobContext): Promise<unknown>;
}

/** The members of `@launchwrighthq/queue` that llm calls. */
export interface QueuePeer {
  readonly QUEUE: Token<unknown>;
  schedule(name: string, cron: string, def: PeerJobDef): () => void;
}

/** `@launchwrighthq/queue`, or undefined when it is not installed. */
export function queuePeer(): Promise<QueuePeer | undefined> {
  return optionalPeer<QueuePeer>(QUEUE_PEER, () => import(/* @vite-ignore */ QUEUE_PEER));
}
