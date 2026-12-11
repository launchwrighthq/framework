import type { AuditPeer } from './peers.mts';

/** Imports `@launchwrighthq/audit`. Rejects when it is not installed. */
export function importAudit(): Promise<AuditPeer>;
