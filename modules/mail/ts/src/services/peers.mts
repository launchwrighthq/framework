// The optional peer `queue` of mail. It loads through `optionalPeer` with a literal specifier of
// `peer-imports.mjs`, and the interface lists only the members that mail calls, so a consumer without `queue` type-checks
// the mail sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { type Container, LaunchwrightError, type Logger, optionalPeer, type z } from '@launchwrighthq/kernel';
import { importQueue } from './peer-imports.mjs';

const QUEUE_PEER = '@launchwrighthq/queue';

/** The parts of a queue `JobContext` that the mail jobs read. */
export interface PeerJobContext {
  readonly container: Container;
  readonly log: Logger;
}

/** A job of mail in the shape of `JobDef<void>` of `queue`. */
export interface PeerJobDef {
  kind: string;
  schema: z.ZodType<void>;
  maxAttempts?: number;
  handle(payload: void, ctx: PeerJobContext): Promise<unknown>;
}

/** The members of `@launchwrighthq/queue` that mail calls. */
export interface QueuePeer {
  schedule(name: string, cron: string, def: PeerJobDef): () => void;
  stepBackoffMs(attempt: number, steps: readonly number[]): number;
}

/** `@launchwrighthq/queue`, or throws `mail.outbox.queue` with `why` when it is not installed. */
export async function requireQueue(why: string): Promise<QueuePeer> {
  const queue = await optionalPeer<QueuePeer>(QUEUE_PEER, importQueue);
  if (queue === undefined) throw new LaunchwrightError('mail.outbox.queue', `${why}: install @launchwrighthq/queue.`);
  return queue;
}
