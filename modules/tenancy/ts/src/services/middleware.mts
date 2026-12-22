// The tenant middleware of an http route group. It does not import `http`.
import { bindRequestTenant } from '@launchwrighthq/db';
import type { Container } from '@launchwrighthq/kernel';
import type { TenantRow } from '../schema.mts';
import { CURRENT_TENANT, TENANT_RESOLUTION } from '../tokens.mts';

/**
 * The part of a request context that the middleware reads and writes. It is structural, so an
 * http context with `req` and a request scope `container` fits.
 */
export interface TenantContext {
  req: Request;
  /** The request scope. The middleware gets `TENANT_RESOLUTION` and binds `TENANT_SCOPE` in it. */
  container: Container;
  /** True when an earlier middleware trusts the caller (an internal service). */
  trusted?: boolean;
  /** The host that the browser asked for. The `http` module sets it from a trusted `X-Forwarded-Host` behind an edge. */
  host?: string;
  /** Set by the middleware: the tenant of the request. */
  tenant?: TenantRow;
}

export type TenantMiddleware<C extends TenantContext = TenantContext> = (ctx: C, next: () => Promise<Response>) => Promise<Response>;

export interface TenantMiddlewareOptions<C extends TenantContext = TenantContext> {
  /**
   * Decides whether the caller is trusted, so that the `header` resolver may read `X-Tenant`.
   * Default: `ctx.trusted === true`. Never trust a value that the caller sends without proof.
   */
  trust?: (ctx: C) => boolean | Promise<boolean>;
}

/**
 * Resolves the tenant of the request, binds it as the ambient tenant, as `TENANT_SCOPE` and as
 * `CURRENT_TENANT`, sets `ctx.tenant`, and runs `next`. It needs an open tenant frame: `http` opens
 * one per request, and another server calls it inside `runInTenantFrame` of `@launchwrighthq/db`.
 * - No resolver names a tenant, or the tenant does not exist: `404 { "error": "tenant_not_found" }`.
 * - The tenant is suspended: `403 { "error": "tenant_suspended" }`.
 */
export function tenantMiddleware<C extends TenantContext = TenantContext>(opts: TenantMiddlewareOptions<C> = {}): TenantMiddleware<C> {
  const trust = opts.trust ?? ((ctx: C) => ctx.trusted === true);
  return async (ctx, next) => {
    const trusted = await trust(ctx);
    const result = await ctx.container.get(TENANT_RESOLUTION).resolve({ req: ctx.req, trusted, ...(ctx.host !== undefined ? { host: ctx.host } : {}) });
    if (result.kind !== 'found') return Response.json({ error: 'tenant_not_found' }, { status: 404 });
    if (result.tenant.status !== 'active') return Response.json({ error: 'tenant_suspended' }, { status: 403 });
    bindRequestTenant(ctx.container, result.tenant.id);
    ctx.container.instance(CURRENT_TENANT, result.tenant);
    ctx.tenant = result.tenant;
    return next();
  };
}
