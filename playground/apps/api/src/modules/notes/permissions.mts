import { definePermissions } from '@launchwrighthq/rbac';

/** The permission leaves of the notes. */
export const notesPermissions = definePermissions('notes', ['read', 'write']);
