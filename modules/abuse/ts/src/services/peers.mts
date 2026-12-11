// The optional peers of abuse: `audit`, and `cache`, `db`, `http` and `queue`, which only the
// package root needs. `audit` loads with a variable specifier, the other four through the literal
// imports of `peer-imports.mjs`. The interfaces list only the members that abuse calls, so a
// project without the peers type-checks the abuse sources. `tests/unit/services/peers.test.mts`
// assigns the real modules.
import { LaunchwrightError, optionalPeer, type PeerLeaderLock, type QueuePeer, type Token } from '@launchwrighthq/kernel';
import type { ListFetch } from '../commands/abuse.command.mts';
import { importCache, importDb, importHttp, importQueue } from './peer-imports.mjs';
import type { RetentionDb } from './retention.mts';
import type { RiskCounter, RiskPolicies } from './risk.mts';

const AUDIT_PEER = '@launchwrighthq/audit';
const CACHE_PEER = '@launchwrighthq/cache';
const DB_PEER = '@launchwrighthq/db';
const HTTP_PEER = '@launchwrighthq/http';
const QUEUE_PEER = '@launchwrighthq/queue';

/** The part of the audit log behind `AUDIT` that the retention policy `audit.log` calls. */
export interface PeerAuditLog {
  /** Deletes the rows older than `olderThan` and returns their count. */
  prune(olderThan: Date): Promise<number>;
}

/** The members of `@launchwrighthq/audit` that abuse reads. */
export interface AuditPeer {
  readonly AUDIT: Token<PeerAuditLog>;
}

/** The members of `@launchwrighthq/cache` that abuse reads: the driver of the velocity counters. */
export interface CachePeer {
  readonly CACHE: Token<{ driver(name?: string): RiskCounter }>;
}

/** The members of `@launchwrighthq/db` that abuse reads. */
export interface DbPeer {
  readonly DB: Token<RetentionDb>;
}

/** The members of `@launchwrighthq/http` that abuse reads. */
export interface HttpPeer {
  readonly RATE_POLICIES: Token<RiskPolicies>;
  /** The fetch of `lw abuse disposable update`, which refuses a private address. */
  readonly safeFetch: ListFetch;
}

/** The members of `@launchwrighthq/queue` that abuse reads: the job schedule and the leader lock. */
export interface AbuseQueuePeer extends QueuePeer {
  leader(name: string, db: RetentionDb): PeerLeaderLock;
}

/** The peers of the package root. A peer that is not installed is undefined. */
export interface AbusePeers {
  readonly cache: CachePeer | undefined;
  readonly db: DbPeer | undefined;
  readonly http: HttpPeer | undefined;
  readonly queue: AbuseQueuePeer | undefined;
}

/** `@launchwrighthq/audit`, or undefined when it is not installed. */
export function auditPeer(): Promise<AuditPeer | undefined> {
  return optionalPeer<AuditPeer>(AUDIT_PEER, () => import(/* @vite-ignore */ AUDIT_PEER));
}

async function loadPeers(): Promise<AbusePeers> {
  const [cache, db, http, queue] = await Promise.all([
    optionalPeer(CACHE_PEER, importCache),
    optionalPeer(DB_PEER, importDb),
    optionalPeer(HTTP_PEER, importHttp),
    optionalPeer(QUEUE_PEER, importQueue),
  ]);
  return { cache, db, http, queue };
}

/**
 * The installed peers, loaded once when the package root loads. The provider binds its services in
 * the synchronous `register()`, so it needs the peer tokens before the first `app.get`. The
 * `checks` entry never loads this file.
 */
export const peers: AbusePeers = await loadPeers();

/** `peer`, or `abuse.peer.missing` with the package `name` when it is not installed. */
export function needPeer<T>(peer: T | undefined, name: keyof AbusePeers): T {
  if (peer !== undefined) return peer;
  throw new LaunchwrightError('abuse.peer.missing', `The abuse module needs @launchwrighthq/${name}, which is not installed. Run lw add ${name}.`, {
    context: { module: 'abuse', package: `@launchwrighthq/${name}` },
  });
}
