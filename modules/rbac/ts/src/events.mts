// The events of `rbac`. `RbacStore` emits each one through the kernel event bus after the change
// commits. With the `queue` outbox, the relay delivers it. contracts/events/rbac.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';

export interface RoleChangedPayload {
  roleId: string;
  slug: string;
  /** null: a global role. */
  tenantId: string | null;
}

export interface RoleUpdatedPayload extends RoleChangedPayload {
  /** The new label. */
  label: string;
}

export interface RoleAssignmentPayload {
  userId: string;
  roleId: string;
  /** null: the assignment holds in every tenant. */
  tenantId: string | null;
}

export interface RolePermissionsPayload {
  roleId: string;
  /** The leaves that the change added or took away. */
  permissions: string[];
}

export const roleCreated = defineEvent<RoleChangedPayload>('rbac.role_created');
export const roleUpdated = defineEvent<RoleUpdatedPayload>('rbac.role_updated');
export const roleDeleted = defineEvent<RoleChangedPayload>('rbac.role_deleted');
export const roleAssigned = defineEvent<RoleAssignmentPayload>('rbac.role_assigned');
export const roleUnassigned = defineEvent<RoleAssignmentPayload>('rbac.role_unassigned');
export const permissionsGranted = defineEvent<RolePermissionsPayload>('rbac.permissions_granted');
export const permissionsRevoked = defineEvent<RolePermissionsPayload>('rbac.permissions_revoked');
