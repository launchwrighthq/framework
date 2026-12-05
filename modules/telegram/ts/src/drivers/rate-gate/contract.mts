// The `rate-gate` driver kind: slots per key for outbound sends (29 msg/s per bot, 1 msg/s per
// chat) and a pause per key after a 429. The sender waits the time that `take` returns, then tries
// again, so a slot is never lost and a message is never dropped. When a `ratelimit` policy gives the
// slots, the sender asks the gate only for the pause (`paused`).
import type { Driver } from '@launchwrighthq/kernel';

export const RATE_GATE_SPEC_VERSION = '2';

/** - `shared`: every process on the same store shares the slots (cache with Redis). */
export const RATE_GATE_CAPABILITIES = ['shared'] as const;

export interface RateGate extends Driver {
  /**
   * Takes one slot of `key`: at most `limit` slots in each window of `windowMs`. Returns 0 when it
   * took the slot, else the ms to wait before the next try. A paused key returns the rest of the pause.
   */
  take(key: string, limit: number, windowMs: number): Promise<number>;
  /** Blocks `key` until `untilMs` (epoch ms). A later pause never shortens an earlier one. */
  pause(key: string, untilMs: number): Promise<void>;
  /** The ms left of the pause of `key`, or 0 when it has none. It takes no slot. */
  paused(key: string): Promise<number>;
}
