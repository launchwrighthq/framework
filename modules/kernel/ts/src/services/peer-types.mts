// The shapes of the optional peers `queue` and `observe` that other modules share. A module loads
// the peer through `optionalPeer` and its `peer-imports.mjs` file, and types the result with these,
// so a project without the peer type-checks the module. Each interface lists only the members that the
// callers use. `modules/queue/ts/tests/unit/kernel-peer.test.mts` and
// `modules/observe/ts/tests/unit/kernel-peer.test.mts` assign the real modules to them.
import type { ZodType } from 'zod';
import type { Token } from '../tokens.mts';
import type { Container } from './container.mts';
import type { Logger } from './logger.mts';

/** The parts of a `JobContext` of `queue` that a job of another module reads. */
export interface PeerJobContext {
  readonly id: string;
  /** Aborts when the worker loses the lease or stops. */
  readonly signal: AbortSignal;
  /** The container scope of this run. */
  readonly container: Container;
  readonly log: Logger;
}

/** A job definition in the shape of `JobDef<P>` of `queue`. */
export interface PeerJobDef<P> {
  kind: string;
  schema: ZodType<P>;
  maxAttempts?: number;
  backoff?: { baseMs: number; maxMs: number };
  handle(payload: P, ctx: PeerJobContext): Promise<unknown>;
}

/** The members of a `LeaderLock` of `queue`. */
export interface PeerLeaderLock {
  acquire(): Promise<boolean>;
  release(): Promise<void>;
}

/**
 * The members of `@launchwrighthq/queue` that register a job. `Q` is the part of the queue manager
 * behind `QUEUE` that the module calls. A module that calls more of the package extends this
 * interface with those members.
 */
export interface QueuePeer<Q = unknown> {
  readonly QUEUE: Token<Q>;
  /** Registers `def` by its kind and returns it. A second call with the same object changes nothing. */
  job<P>(def: PeerJobDef<P>): PeerJobDef<P>;
  /**
   * Registers `def` and runs it on `cron`. The return value removes the schedule. With `tenants`
   * `each`, each due time starts one job per active tenant. Default `none`: one job with no tenant.
   */
  schedule(name: string, cron: string, def: PeerJobDef<void>, opts?: { tenants?: 'each' | 'none' }): () => void;
}

/** The members of a metrics driver of `observe`. */
export interface PeerMetricsDriver {
  counter(name: string, value?: number, tags?: Record<string, string>): void;
  gauge(name: string, value: number, tags?: Record<string, string>): void;
  histogram(name: string, value: number, tags?: Record<string, string>): void;
}

/** The members of the metrics manager of `observe` behind `METRICS`. */
export interface PeerMetrics {
  /** The default metrics driver. */
  driver(): PeerMetricsDriver;
}

/** The members of `@launchwrighthq/observe` that give a module the metrics. */
export interface ObservePeer {
  readonly METRICS: Token<PeerMetrics>;
}
