// The permission leaves of `notify`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `notify.read`: read the deliveries, preferences and inboxes of other users (a console view).
 * - `notify.send`: send a notification from a console or an API endpoint.
 * A user reads and changes their own inbox, preferences and quiet window without a leaf.
 */
export const notifyPermissions = definePermissions('notify', ['read', 'send']);
