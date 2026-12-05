// The per-user admission limiter: one expensive handler per user at a
// time, so one user cannot run two heavy jobs at once. A second call for the same user waits in a
// bounded queue; a call past the bound is refused. Different users never block each other.
//
// This limiter is per process by design, like the in-memory rate bucket of the sender. With two or
// more replicas, each one admits its own one-per-user, so a user on two replicas can run two jobs. A
// strict global one-per-user needs a shared lock in the state store, which this helper does not take.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The error code of a refused admission. */
export const ADMISSION_BUSY = 'telegram.admission.busy';

/** The default waiting room per user. */
export const DEFAULT_ADMISSION_QUEUE = 100;

export interface AdmissionOptions {
  /** The most waiters per user while one handler runs. A further call is refused. Default 100. */
  maxQueue?: number;
}

/** True for the error that a refused admission throws. */
export function isAdmissionBusy(error: unknown): boolean {
  return error instanceof LaunchwrightError && error.code === ADMISSION_BUSY;
}

/** The per-user slot: whether a handler runs now, and the resolvers of the waiters. */
interface Slot {
  active: boolean;
  queue: Array<() => void>;
}

/**
 * Runs at most one handler per user at a time. `run(userId, fn)` runs `fn` when the user's slot is
 * free, or waits for it, or throws `telegram.admission.busy` when the waiting room is full.
 */
export class AdmissionLimiter {
  private readonly maxQueue: number;
  private readonly slots = new Map<number, Slot>();

  constructor(opts: AdmissionOptions = {}) {
    this.maxQueue = opts.maxQueue ?? DEFAULT_ADMISSION_QUEUE;
  }

  /** The number of users with a handler running or queued now. */
  get size(): number {
    return this.slots.size;
  }

  async run<T>(userId: number, fn: () => Promise<T>): Promise<T> {
    const slot = this.slotFor(userId);
    if (slot.active) {
      if (slot.queue.length >= this.maxQueue) {
        throw new LaunchwrightError(ADMISSION_BUSY, `User ${userId} already has a handler running and the queue is full.`, {
          context: { userId, maxQueue: this.maxQueue },
        });
      }
      await new Promise<void>((resolve) => slot.queue.push(resolve));
    } else {
      slot.active = true;
    }
    try {
      return await fn();
    } finally {
      this.release(userId, slot);
    }
  }

  private slotFor(userId: number): Slot {
    let slot = this.slots.get(userId);
    if (!slot) {
      slot = { active: false, queue: [] };
      this.slots.set(userId, slot);
    }
    return slot;
  }

  /** Hands the slot to the next waiter, or frees it when no one waits. */
  private release(userId: number, slot: Slot): void {
    const next = slot.queue.shift();
    if (next) {
      next();
      return;
    }
    slot.active = false;
    if (slot.queue.length === 0) this.slots.delete(userId);
  }
}
