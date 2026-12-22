// The door of the partner API: who calls, for which partner, with which leaves. A key acts as the
// person who made it, and an OAuth token as the person who granted it; the door reads the partner
// and the person again on each call. Refusals: 401 an unknown key, token or person or the API switch
// off, 403 a partner that is off or a key or token of another tenant than the host, 404 a route that the caller may not see, 429 over a limit.
import { bearerOf } from '@launchwrighthq/api';
import { bindRequestTenant } from '@launchwrighthq/db';
import { type GuardResult, HttpError, type Middleware, RATE_STORE, type RequestContext, type RouteEntry } from '@launchwrighthq/http';
import { CLOCK } from '@launchwrighthq/kernel';
import { requestTenant } from '@launchwrighthq/rbac';
import { orgOf, type PartnerScope } from '../../partner/services/kind.mts';
import type { ApiKeyAccess, PartnerRow } from '../../schema.mts';
import { partnerFeatures } from '../../services/access.mts';
import { chargeCall } from '../../services/api-access.mts';
import { partnerError } from '../../services/errors.mts';
import { holdsLeaf } from '../../services/leaves.mts';
import { PARTNER_KIND } from '../../services/partners.mts';
import { PARTNER_LEAVES, PARTNER_MEMBERS, PARTNERS } from '../../tokens.mts';
import { PARTNER_API_KEYS, PARTNER_OAUTH } from '../tokens.mts';
import { isWrite, type PartnerApiEntry } from './catalogue.mts';

/** The auth method of the partner API routes. */
export const PARTNER_API_AUTH = 'partner-api';

export interface PartnerCaller {
  readonly partner: PartnerRow;
  readonly personId: string;
  readonly role: 'owner' | 'member';
  /** The live leaves of the person. A `read` caller holds no `.write` leaf. */
  readonly leaves: ReadonlySet<string>;
  readonly access: ApiKeyAccess;
  readonly via: 'api-key' | 'mcp';
  readonly keyId?: string;
  readonly clientId?: string;
}

const CALLER = 'partners.api.caller';

const unknownCaller = (): HttpError => partnerError(401, 'partners.api.key.invalid', 'The API key or token is not valid, revoked, or its person left the partner.');
const notFound = (): HttpError => new HttpError(404, 'http.not_found', 'Not found');

/** The live leaves of a person of a partner: every leaf for the owner, the stored set of a live member, else null. */
async function liveLeaves(ctx: RequestContext, partner: PartnerRow, personId: string): Promise<{ role: 'owner' | 'member'; leaves: string[] } | null> {
  const registry = ctx.get(PARTNER_LEAVES);
  if (personId === partner.ownerId) return { role: 'owner', leaves: [...registry.all()] };
  const member = await ctx.get(PARTNER_MEMBERS).live(partner.id, personId);
  return member === null ? null : { role: 'member', leaves: registry.setOf(member.permissions) };
}

/** The caller of a partner and a person, or a refusal: 401 for a removed partner, a lost person or the API switch off, 403 for a partner that is off. */
async function callerFor(ctx: RequestContext, partner: PartnerRow | null, personId: string, rest: Pick<PartnerCaller, 'access' | 'via' | 'keyId' | 'clientId'>): Promise<PartnerCaller> {
  if (partner === null || partner.status === 'removed') throw unknownCaller();
  if (!partner.apiEnabled) throw partnerError(401, 'partners.api.off', 'API access is off for this partner.');
  if (partner.status !== 'active') throw partnerError(403, 'partners.api.inactive', 'This partner is switched off.', { partner: partner.slug });
  const live = await liveLeaves(ctx, partner, personId);
  if (live === null) throw unknownCaller();
  const leaves = rest.access === 'write' ? live.leaves : live.leaves.filter((l) => !l.endsWith('.write'));
  return { ...rest, partner, personId, role: live.role, leaves: new Set(leaves) };
}

/** The caller of a partner API key. */
export async function keyCaller(ctx: RequestContext, key: string, via: PartnerCaller['via']): Promise<PartnerCaller> {
  const row = await ctx.get(PARTNER_API_KEYS).verify(key, requestTenant(ctx));
  if (row === undefined) throw unknownCaller();
  const partner = await ctx.get(PARTNERS).get(row.tenantId, row.partnerId);
  return callerFor(ctx, partner, row.createdBy, { access: row.access as ApiKeyAccess, via, keyId: row.id });
}

/** The caller of an access token of the partner issuer, or undefined when the token is not one. */
export async function tokenCaller(ctx: RequestContext, token: string): Promise<PartnerCaller | undefined> {
  const actor = await ctx.get(PARTNER_OAUTH).verifyAccessToken(token, requestTenant(ctx));
  if (actor === undefined) return undefined;
  const found = await ctx.get(PARTNERS).ofUser(actor.tenantId, actor.userId, { inactive: true });
  const access = (actor.scopes ?? []).includes('partner.write') ? 'write' : 'read';
  return callerFor(ctx, found?.partner ?? null, actor.userId, { access, via: 'mcp', ...(actor.clientId !== undefined ? { clientId: actor.clientId } : {}) });
}

/** Binds the caller to the request: the actor of the audit and the idempotency keys, and the tenant of the queries and the scope. */
export function enter(ctx: RequestContext, caller: PartnerCaller): void {
  const scopes = caller.access === 'write' ? ['partner.read', 'partner.write'] : ['partner.read'];
  ctx.actor = {
    id: caller.personId,
    userId: caller.personId,
    tenantId: caller.partner.tenantId,
    via: caller.via,
    scopes,
    ...(caller.keyId !== undefined ? { keyId: caller.keyId } : {}),
    ...(caller.clientId !== undefined ? { clientId: caller.clientId } : {}),
  } as NonNullable<RequestContext['actor']>;
  ctx.vars.set(CALLER, caller);
  bindRequestTenant(ctx.container, caller.partner.tenantId);
}

/** The caller of the request. A request that the door did not admit: 401. */
export function callerOf(ctx: RequestContext): PartnerCaller {
  const caller = ctx.vars.get(CALLER) as PartnerCaller | undefined;
  if (caller === undefined) throw unknownCaller();
  return caller;
}

/** The scope of the twin handlers for a caller: the person acts, with its live leaves. */
export function scopeOf(caller: PartnerCaller): PartnerScope {
  return { kind: PARTNER_KIND, org: orgOf(caller.partner), actorId: caller.personId, accountId: caller.personId, operatorView: false, permissions: caller.leaves, via: caller.via };
}

/** True when the caller may see and call the entry: its leaf, its switch, and write access for a write. */
export function admits(caller: PartnerCaller, entry: PartnerApiEntry): boolean {
  if (entry.leaf !== null && !holdsLeaf(caller.leaves, entry.leaf)) return false;
  if (entry.feature !== undefined && !partnerFeatures(caller.partner).includes(entry.feature)) return false;
  return !isWrite(entry) || caller.access === 'write';
}

/** The gate of one entry: 404 for an entry the caller may not see, then the hourly limit of its cost class. */
export function entryGate(entry: PartnerApiEntry): (ctx: RequestContext) => Promise<void> {
  return async (ctx) => {
    const caller = callerOf(ctx);
    if (!admits(caller, entry)) throw notFound();
    await chargeCall(ctx.get(RATE_STORE), caller.partner, entry.cost, ctx.get(CLOCK).now());
  };
}

/**
 * The guard of the auth method `partner-api` (bound in `HTTP_GUARDS`): a partner API key in
 * `Authorization: Bearer`. No key or a bad one: 401 with `WWW-Authenticate: Bearer`.
 */
export function partnerApiGuard(route: RouteEntry): GuardResult | undefined {
  if (!route.auth?.includes(PARTNER_API_AUTH)) return undefined;
  const middleware: Middleware = async (ctx, next) => {
    const key = bearerOf(ctx.req);
    if (key === undefined) throw new HttpError(401, 'partners.api.key.missing', 'Send a partner API key: Authorization: Bearer lwp_...', { headers: { 'www-authenticate': 'Bearer' } });
    try {
      enter(ctx, await keyCaller(ctx, key, 'api-key'));
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) throw new HttpError(401, err.code, err.message, { headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, cause: err });
      throw err;
    }
    return next();
  };
  return { middleware, enforces: ['auth'] };
}
