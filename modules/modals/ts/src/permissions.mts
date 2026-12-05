// The permission leaves of `modals`.
import { definePermissions } from '@launchwrighthq/rbac';

/** `modals.read`: read the show records of every user (the console "All modals" table and the modals tab of a user). */
export const modalsPermissions = definePermissions('modals', ['read']);
