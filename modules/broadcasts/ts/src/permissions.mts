// The permission leaves of `broadcasts`. An API key carries them as scopes.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `broadcasts.read`: list campaigns, read one, its stats, the criteria and the live count.
 * - `broadcasts.write`: create, edit and delete a draft; ask for a translation draft.
 * - `broadcasts.send`: send, schedule, pause, resume and cancel.
 */
export const broadcastsPermissions = definePermissions('broadcasts', ['read', 'write', 'send']);

/** `broadcasts.templates.write`: save, change and delete the templates of the tenant. */
export const broadcastTemplatePermissions = definePermissions('broadcasts.templates', ['write']);
