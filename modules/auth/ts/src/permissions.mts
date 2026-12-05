// The permission leaves of `auth`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `auth.impersonate`: sign in as another user of the tenant who holds no leaf that the actor lacks.
 * - `auth.revoke`: list and end the sessions of other users, and read their devices and events.
 * - `auth.merge`: merge two users of the tenant, and read the account ledger.
 * - `auth.invite`: invite an email to the tenant, list and revoke invites.
 */
export const authPermissions = definePermissions('auth', ['impersonate', 'revoke', 'merge', 'invite']);

/** `auth.identities.write`: remove an identity of another user. */
export const authIdentityPermissions = definePermissions('auth.identities', ['write']);
