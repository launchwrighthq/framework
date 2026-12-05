// The permission leaves of `payments`.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `payments.read`: see the orders and payments of the tenant.
 * - `payments.refund`: refund a payment, and cancel the subscription of another subject.
 */
export const paymentsPermissions = definePermissions('payments', ['read', 'refund']);
