// The permission leaves of `webhooks`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `webhooks.read`: see the endpoints of a tenant and their delivery log.
 * - `webhooks.write`: add, change, remove endpoints, rotate their secrets, and resend deliveries.
 */
export const webhooksPermissions = definePermissions('webhooks', ['read', 'write']);
