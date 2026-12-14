import { definePermissions } from '@launchwrighthq/rbac';

/**
 * The operator leaves of `partners`. `read`: the partner list, a partner and its pages.
 * `write`: create, rename, switch, remove a partner and change its members. `login_as`: the
 * sign-in link and Log in as. `broadcasts`, `settlement` and `bots`: the requests of those kinds.
 */
export const partnersPermissions = definePermissions('partners', ['read', 'write', 'login_as', 'broadcasts', 'settlement', 'bots']);

/** The operator leaf of the campaigns of every partner: the cross-partner totals and the admin MCP tool. */
export const campaignsPermissions = definePermissions('campaigns', ['read']);
