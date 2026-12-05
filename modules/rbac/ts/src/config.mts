import { z } from '@launchwrighthq/kernel';
import { LEAF } from './services/registry.mts';

/**
 * Config section `rbac`.
 * - `permissions`: more leaves (`area.verb`) for the registry, for a project with no
 *   `permissions.mts`. A malformed leaf fails boot with the key named.
 */
export const rbacConfig = z.strictObject({
  permissions: z.array(z.string().regex(LEAF, 'is not a permission leaf "area.verb"')).default([]),
});
export type RbacConfig = z.infer<typeof rbacConfig>;
