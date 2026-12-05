// The leaves that only the console endpoints of `auth` use.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * `users.read`: list the users of the tenant, read one user with identities and a sessions
 * summary, and export the data of one user. `users.erase`: erase the data of one user.
 */
export const authConsolePermissions = definePermissions('users', ['read', 'erase']);
