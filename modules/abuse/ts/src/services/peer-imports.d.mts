import type { AbuseQueuePeer, AuditPeer, CachePeer, DbPeer, HttpPeer } from './peers.mts';

/** Imports `@launchwrighthq/audit`. Rejects when it is not installed. */
export function importAudit(): Promise<AuditPeer>;
/** Imports `@launchwrighthq/cache`. Rejects when it is not installed. */
export function importCache(): Promise<CachePeer>;
/** Imports `@launchwrighthq/db`. Rejects when it is not installed. */
export function importDb(): Promise<DbPeer>;
/** Imports `@launchwrighthq/http`. Rejects when it is not installed. */
export function importHttp(): Promise<HttpPeer>;
/** Imports `@launchwrighthq/queue`. Rejects when it is not installed. */
export function importQueue(): Promise<AbuseQueuePeer>;
