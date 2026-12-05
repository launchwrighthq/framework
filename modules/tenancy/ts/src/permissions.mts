// The permission leaves of `tenancy`, for the tenant console.
import { definePermissions } from '@launchwrighthq/rbac';

/**
 * - `tenancy.read`: see tenants and their brands.
 * - `tenancy.write`: create tenants, rename them, suspend and resume them.
 * - `tenancy.domains`: add, check and remove the custom domains of a tenant.
 */
export const tenancyPermissions = definePermissions('tenancy', ['read', 'write', 'domains']);
