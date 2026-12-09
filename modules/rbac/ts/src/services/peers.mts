// The optional peer `audit` of rbac. It loads through `optionalPeer` with a variable specifier,
// and the interface lists only the members that rbac reads, so a project without `audit`
// type-checks the rbac sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';
import type { RbacAuditSink } from './rbac.mts';

const AUDIT_PEER = '@launchwrighthq/audit';

/** The members of `@launchwrighthq/audit` that rbac reads. */
export interface AuditPeer {
  readonly AUDIT: Token<RbacAuditSink>;
}

/** `@launchwrighthq/audit`, or undefined when it is not installed. */
export function auditPeer(): Promise<AuditPeer | undefined> {
  return optionalPeer<AuditPeer>(AUDIT_PEER, () => import(/* @vite-ignore */ AUDIT_PEER));
}
