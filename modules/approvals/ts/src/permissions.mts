// The permission leaves of `approvals` itself.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `approvals.read`: see the queue and its count.
 * - `approvals.review`: approve or reject a request. The reviewer also needs the review
 *   permission of the request's kind.
 */
export const approvalsPermissions = definePermissions('approvals', ['read', 'review']);
