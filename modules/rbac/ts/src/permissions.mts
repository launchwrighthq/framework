// The permission leaves of `rbac` itself.
import { definePermissions } from './services/registry.mts';

/**
 * - `roles.read`: see roles, their leaves and their members.
 * - `roles.write`: create roles, grant and revoke leaves.
 * - `roles.assign`: give a role to a user and take it back.
 */
export const rbacPermissions = definePermissions('roles', ['read', 'write', 'assign']);
