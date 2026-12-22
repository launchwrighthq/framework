// The accounts belong to the company and not to a tenant, so a leaf in the tenant of the actor is
// not enough: the owner of any tenant holds every leaf there.
import { rbacActor } from '@launchwrighthq/api';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { HttpError, type RequestContext } from '@launchwrighthq/http';
import { RBAC } from '@launchwrighthq/rbac';

/** Refuses with 403 `userbots.company` an actor whose `leaf` comes from no global role and no role of the default tenant. */
export const companyGate =
  (leaf: string) =>
  async (ctx: RequestContext): Promise<void> => {
    if (await ctx.get(RBAC).can(rbacActor(ctx), leaf, DEFAULT_TENANT_ID)) return;
    throw new HttpError(403, 'userbots.company', `The accounts belong to the company: ${leaf} must come from a global role or a role of the default tenant`);
  };
