import { type Clock, messageOf, systemClock } from '@launchwrighthq/kernel';
import { DEFAULT_SEND_LIMITS, type SendLimits, SendQueue } from './send-queue.mts';

/** Writes a failure of a timed flush to stderr, because no caller waits for that flush. */
export function reportToStderr(driver: string, clock: Clock = systemClock): (err: unknown) => void {
  return (err) => {
    process.stderr.write(`${JSON.stringify({ level: 'error', time: clock.date().toISOString(), msg: `${driver}: flush failed`, error: messageOf(err) })}\n`);
  };
}

/**
 * A buffer that sends its items in batches: when it holds `size` items, when `intervalMs`
 * passes after the first buffered item, or on flush(). A SendQueue of `driver` sends the batches
 * in order and caps the batches that wait.
 */
export class Batch<T> {
  private items: T[] = [];
  private timer: NodeJS.Timeout | undefined;
  private readonly queue: SendQueue<T[]>;

  constructor(
    send: (items: T[]) => Promise<void>,
    private readonly size: number,
    private readonly intervalMs: number,
    private readonly onTimedError: (err: unknown) => void,
    driver = 'batch',
    limits: SendLimits = DEFAULT_SEND_LIMITS,
  ) {
    this.queue = new SendQueue(driver, send, limits);
  }

  /** The batches that wait for a send, the batch in flight included. */
  get pending(): number {
    return this.queue.pending;
  }

  /** The batches that the cap dropped. */
  get dropped(): number {
    return this.queue.dropped;
  }

  /** Adds an item. When the batch is full, the returned promise waits for the send. */
  async push(item: T): Promise<void> {
    this.items.push(item);
    if (this.items.length >= this.size) return this.flush();
    this.arm();
  }

  /** Sends every buffered item. Rejects when this send fails. With nothing buffered, waits for the queue. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const items = this.items.splice(0);
    if (items.length === 0) return this.queue.idle();
    return this.queue.enqueue(items);
  }

  private arm(): void {
    if (this.timer || this.intervalMs <= 0) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush().catch(this.onTimedError);
    }, this.intervalMs);
    this.timer.unref();
  }
}
