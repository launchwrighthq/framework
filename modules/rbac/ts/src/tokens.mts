import { token } from '@launchwrighthq/kernel';
import type { RbacService } from './services/rbac.mts';
import type { PermissionRegistry } from './services/registry.mts';

/**
 * All permission leaves of all modules and the project. A module that requires `rbac` adds its
 * leaves in its own `register()`: `app.get(PERMISSIONS).register(set)`.
 */
export const PERMISSIONS = token<PermissionRegistry>('rbac.permissions');

/** Roles, grants, assignments and permission checks. */
export const RBAC = token<RbacService>('rbac');
