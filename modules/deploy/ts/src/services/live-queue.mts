// The ordered queue of the live writes of one deploy run.
import { messageOf } from '@launchwrighthq/kernel';
import type { Masker } from './mask.mts';

interface LiveWrite {
  /** What the write replaces in the store. A newer write with the same key makes this one stale. */
  key: string;
  write(): Promise<void>;
}

/**
 * Runs the live writes of one run one at a time, in call order. `push` returns at once, so a step
 * never waits for the store. A write that has a newer one with the same key behind it is skipped.
 * A failed write prints one line through `err` and the queue goes on: the next write is the retry.
 */
export class LiveWriteQueue {
  private readonly pending: LiveWrite[] = [];
  private running: Promise<void> | undefined;

  constructor(
    private readonly mask: Masker,
    private readonly err: (line: string) => void,
  ) {}

  /** Queues `write`. The caller takes its snapshot before the call, so a later change does not leak in. */
  push(key: string, write: () => Promise<void>): void {
    this.pending.push({ key, write });
    // The loop clears `running` in the same tick that it finds the queue empty, so no push is lost.
    if (this.running === undefined) this.running = this.run();
  }

  /** Resolves when every queued write ran or was skipped. */
  async drain(): Promise<void> {
    while (this.running !== undefined) await this.running;
  }

  private async run(): Promise<void> {
    for (let next = this.pending.shift(); next !== undefined; next = this.pending.shift()) {
      const key = next.key;
      if (this.pending.some((w) => w.key === key)) continue;
      try {
        await next.write();
      } catch (e) {
        this.err(`deploy: live record not written: ${this.mask(messageOf(e))}`);
      }
    }
    this.running = undefined;
  }
}
