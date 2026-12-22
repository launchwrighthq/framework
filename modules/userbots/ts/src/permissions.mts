// The permission leaves of `userbots`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `userbots.read`: the accounts and the figures.
 * - `userbots.write`: add an account, sign it in again, test, limits, enable, disable, remove.
 */
export const userbotsPermissions = definePermissions('userbots', ['read', 'write']);
