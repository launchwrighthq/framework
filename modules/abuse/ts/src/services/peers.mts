// The optional peer `audit` of abuse. It loads through `optionalPeer` with a literal specifier
// of `peer-imports.mjs`, and the interface lists only the members that abuse calls, so a project without `audit`
// type-checks the abuse sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import { importAudit } from './peer-imports.mjs';

const AUDIT_PEER = '@launchwrighthq/audit';

/** The part of the audit log behind `AUDIT` that the retention policy `audit.log` calls. */
export interface PeerAuditLog {
  /** Deletes the rows older than `olderThan` and returns their count. */
  prune(olderThan: Date): Promise<number>;
}

/** The members of `@launchwrighthq/audit` that abuse reads. */
export interface AuditPeer {
  readonly AUDIT: Token<PeerAuditLog>;
}

/** `@launchwrighthq/audit`, or undefined when it is not installed. */
export function auditPeer(): Promise<AuditPeer | undefined> {
  return optionalPeer<AuditPeer>(AUDIT_PEER, importAudit);
}
