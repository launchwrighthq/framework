import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor, RbacService } from '@launchwrighthq/rbac';

/** Throws `tenancy.denied` when the actor does not hold `leaf` in `tenantId`. */
export async function requireLeaf(rbac: Pick<RbacService, 'can'>, actor: Actor, leaf: string, tenantId: string): Promise<void> {
  if (await rbac.can(actor, leaf, tenantId)) return;
  throw new LaunchwrightError('tenancy.denied', `User ${actor.userId} does not hold "${leaf}" in tenant ${tenantId}.`, {
    context: { userId: actor.userId, permission: leaf, tenantId },
  });
}
