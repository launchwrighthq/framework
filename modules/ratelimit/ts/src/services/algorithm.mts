// The three algorithms as pure functions. The memory and fake stores run them directly. The redis
// Lua script and the database upsert do the same steps atomically, and the contract suite checks
// that every store gives the same answers. The Python twin is `services/algorithm.py`.

/** The algorithm of a policy. */
export type Algorithm = 'fixed-window' | 'sliding-window' | 'token-bucket';

/** The short tag of an algorithm in a bucket key and in the redis script. */
export const ALGORITHM_TAG: Readonly<Record<Algorithm, string>> = { 'fixed-window': 'fw', 'sliding-window': 'sw', 'token-bucket': 'tb' };

/** What a store needs to know to take from a bucket. */
export interface Step {
  algorithm: Algorithm;
  /** Takes per window. For a token bucket: the refill per window. */
  limit: number;
  windowMs: number;
  /** The bucket size of a token bucket. Equal to `limit` for the window algorithms. */
  capacity: number;
  /** The units of this take. 0 reads the state. */
  cost: number;
  /**
   * `first-hit`: a fixed window starts at the first take of the bucket, not at a multiple of the
   * window on the clock, so a burst across a clock boundary cannot pass twice the limit.
   */
  anchor?: 'clock' | 'first-hit';
}

/** True for a fixed window that starts at the first take. */
export function isAnchored(s: Pick<Step, 'algorithm' | 'anchor'>): boolean {
  return s.algorithm === 'fixed-window' && s.anchor === 'first-hit';
}

/** The tag of a step in a bucket key: `fa` for an anchored fixed window, else `ALGORITHM_TAG`. */
export function stepTag(s: Pick<Step, 'algorithm' | 'anchor'>): string {
  return isAnchored(s) ? 'fa' : ALGORITHM_TAG[s.algorithm];
}

/**
 * The stored state of one bucket.
 * - fixed window: `count` in the window that starts at `start`.
 * - sliding window: `count` in the window at `start`, `prev` in the window before it.
 * - token bucket: `count` tokens at time `start`.
 */
export interface BucketState {
  count: number;
  prev: number;
  start: number;
}

/** The answer of one take: allowed or not, and the state after it. */
export interface StepResult {
  ok: boolean;
  state: BucketState;
}

/** The start of the window that holds `now`. */
export function windowStart(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs;
}

/**
 * The takes that count in a sliding window at `now`: the previous window fades out over the
 * current one. Every store computes `prev * (W - elapsed) / W + count` in this order, so the stores
 * agree to the last bit.
 */
export function slidingUsed(prev: number, count: number, now: number, windowMs: number): number {
  return (prev * (windowMs - (now - windowStart(now, windowMs)))) / windowMs + count;
}

/** The refill of a token bucket per millisecond. */
export function refillPerMs(step: Pick<Step, 'limit' | 'windowMs'>): number {
  return step.limit / step.windowMs;
}

/**
 * One take from a bucket at `now`. A refused take changes no count. `state` undefined is a new
 * bucket. With `cost` 0 the result is the state at `now` and `ok` is true.
 */
export function step(s: Step, state: BucketState | undefined, now: number): StepResult {
  if (s.algorithm === 'token-bucket') {
    const rate = refillPerMs(s);
    const tokens = state === undefined ? s.capacity : Math.min(s.capacity, state.count + Math.max(0, now - state.start) * rate);
    const ok = tokens >= s.cost;
    return { ok, state: { count: ok ? tokens - s.cost : tokens, prev: 0, start: now } };
  }
  if (isAnchored(s)) {
    // The window lives from its first take for `windowMs`. After it, the next take starts a new one.
    const live = state !== undefined && now >= state.start && now < state.start + s.windowMs;
    const count = live ? state.count : 0;
    const ok = count + s.cost <= s.limit;
    return { ok, state: { count: ok ? count + s.cost : count, prev: 0, start: live ? state.start : now } };
  }
  const ws = windowStart(now, s.windowMs);
  let count = 0;
  let prev = 0;
  if (state !== undefined && state.start === ws) {
    count = state.count;
    prev = state.prev;
  } else if (state !== undefined && state.start === ws - s.windowMs) {
    prev = state.count;
  }
  if (s.algorithm === 'fixed-window') prev = 0;
  const used = s.algorithm === 'sliding-window' ? slidingUsed(prev, count, now, s.windowMs) : count;
  const ok = used + s.cost <= s.limit;
  return { ok, state: { count: ok ? count + s.cost : count, prev, start: ws } };
}

/**
 * How long a store keeps a bucket after a take at `now`. After it, a missing bucket gives the same
 * answer. An anchored window needs `start`, the start of the window after the take.
 */
export function keepMs(s: Step, now: number, start?: number): number {
  if (s.algorithm === 'token-bucket') return Math.ceil(s.capacity / refillPerMs(s)) + 1_000;
  if (isAnchored(s)) return Math.max(1, (start ?? now) + s.windowMs - now);
  const ws = windowStart(now, s.windowMs);
  return (s.algorithm === 'sliding-window' ? 2 * s.windowMs : s.windowMs) - (now - ws);
}

/** The numbers that a caller sees for a state at `now`. */
export interface Outcome {
  remaining: number;
  resetAt: number;
  retryAfterMs: number;
}

/**
 * The remaining takes, the time of a full bucket and the wait of a refused take, from the state
 * after a take at `now`. `ok` false gives a wait of 1 ms at least.
 */
export function outcome(s: Step, result: StepResult, now: number): Outcome {
  const { state } = result;
  const cost = Math.max(1, s.cost);
  if (s.algorithm === 'token-bucket') {
    const rate = refillPerMs(s);
    const remaining = Math.max(0, Math.floor(state.count + 1e-9));
    const resetAt = now + Math.ceil(Math.max(0, s.capacity - state.count) / rate);
    const retryAfterMs = result.ok ? 0 : Math.max(1, Math.ceil((cost - state.count) / rate));
    return { remaining, resetAt, retryAfterMs };
  }
  const ws = state.start;
  if (s.algorithm === 'fixed-window') {
    const resetAt = ws + s.windowMs;
    // At most one window: an anchored start can come from the database clock, which can run ahead of `now`.
    return { remaining: Math.max(0, s.limit - state.count), resetAt, retryAfterMs: result.ok ? 0 : Math.max(1, Math.min(s.windowMs, resetAt - now)) };
  }
  // Sliding window: the previous window fades out over the current one.
  const used = slidingUsed(state.prev, state.count, now, s.windowMs);
  const remaining = Math.max(0, Math.floor(s.limit - used + 1e-9));
  const resetAt = state.count > 0 ? ws + 2 * s.windowMs : ws + s.windowMs;
  if (result.ok) return { remaining, resetAt, retryAfterMs: 0 };
  // The time at which `prev * weight + count + cost <= limit` holds again.
  let at: number;
  if (state.count + cost <= s.limit && state.prev > 0) {
    at = ws + s.windowMs - ((s.limit - state.count - cost) * s.windowMs) / state.prev;
  } else {
    const x = state.count > 0 ? Math.max(0, s.windowMs - ((s.limit - cost) * s.windowMs) / state.count) : 0;
    at = ws + s.windowMs + x;
  }
  return { remaining, resetAt, retryAfterMs: Math.max(1, Math.ceil(at - now)) };
}
