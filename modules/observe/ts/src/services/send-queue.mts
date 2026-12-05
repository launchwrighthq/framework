/** The bounds of the sends of one driver. */
export interface SendLimits {
  /** The most batches that wait, the batch in flight included. Config `observe.maxPendingBatches`. */
  maxPending: number;
  /** Runs once per dropped batch, with the driver name. The manager counts `observe_batches_dropped_total`. */
  onDrop: (driver: string) => void;
}

export const DEFAULT_MAX_PENDING_BATCHES = 10;

export const DEFAULT_SEND_LIMITS: SendLimits = { maxPending: DEFAULT_MAX_PENDING_BATCHES, onDrop: () => undefined };

interface Entry<T> {
  batch: T;
  done: () => void;
  fail: (err: unknown) => void;
}

/**
 * Sends batches one after the other, in order. At most `maxPending` batches wait. A new batch over
 * the cap drops the oldest batch that is not in flight. A dropped batch settles as sent, and
 * `onDrop` counts it, so a stalled endpoint holds a fixed amount of memory.
 */
export class SendQueue<T> {
  private readonly waiting: Array<Entry<T>> = [];
  private running: Promise<void> | undefined;
  private inFlight = false;
  /** The batches that this queue dropped. */
  dropped = 0;

  constructor(
    private readonly driver: string,
    private readonly send: (batch: T) => Promise<void>,
    private readonly limits: SendLimits = DEFAULT_SEND_LIMITS,
  ) {}

  /** The batches that wait, the batch in flight included. */
  get pending(): number {
    return this.waiting.length + (this.inFlight ? 1 : 0);
  }

  /** Queues a batch. Resolves when it is sent or dropped. Rejects when its send fails. */
  enqueue(batch: T): Promise<void> {
    return new Promise<void>((done, fail) => {
      if (this.pending >= this.limits.maxPending) {
        const oldest = this.waiting.shift();
        this.drop();
        if (!oldest) return done();
        oldest.done();
      }
      this.waiting.push({ batch, done, fail });
      this.running ??= this.drain();
    });
  }

  /** Resolves when no batch waits. */
  idle(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  private drop(): void {
    this.dropped += 1;
    this.limits.onDrop(this.driver);
  }

  private async drain(): Promise<void> {
    // The first await comes before any send, so `running` is set before drain() can clear it.
    await Promise.resolve();
    for (let entry = this.waiting.shift(); entry; entry = this.waiting.shift()) {
      this.inFlight = true;
      try {
        await this.send(entry.batch);
        entry.done();
      } catch (err) {
        entry.fail(err);
      } finally {
        this.inFlight = false;
      }
    }
    this.running = undefined;
  }
}
