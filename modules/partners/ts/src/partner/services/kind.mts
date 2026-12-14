// The partner console kind of `console`: its prefixes, its host, its leaves, the scope of a member
// session and the organisation of an operator route. The session scope comes from the principal
// that the resolver of the `auth` kind gave for this request.
import { rbacActor } from '@launchwrighthq/api';
import { sessionActorOf } from '@launchwrighthq/auth';
import { CACHE } from '@launchwrighthq/cache';
import type { ConsoleKindDef, KindSession, TwinOrg, TwinScope } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import type { Actor, ActorVia, Container } from '@launchwrighthq/kernel';
import type { PartnersConfig } from '../../config.mts';
import type { PartnerRow } from '../../schema.mts';
import { partnerFeatures, type PartnerPrincipal } from '../../services/access.mts';
import { partnerMissing } from '../../services/errors.mts';
import type { Granter } from '../../services/members.mts';
import { PARTNER_KIND } from '../../services/partners.mts';
import { PARTNER_LEAVES, PARTNERS } from '../../tokens.mts';

/** The path of the partner routes under the API version. */
export const PARTNER_PREFIX = '/partner-console';
/** The path of the operator twin routes under the API version. */
export const OPERATOR_PREFIX = '/console/partners';
/** The prefix of the enter, session and sign-out routes of the partner console. */
export const PARTNER_AUTH_PREFIX = `/auth/console/${PARTNER_KIND}`;
/** The partner API under its version. The partner host answers it beside the console routes. */
export const PARTNER_API_PATH = '/v1/partner/';

/** The organisation of a twin scope. */
export interface PartnerOrg extends TwinOrg {
  readonly id: string;
  readonly tenantId: string;
  readonly slug: string;
  readonly name: string;
  readonly ownerId: string;
  readonly features: readonly string[];
}

/** A twin scope. `via` is the channel of a call through the partner API or MCP; absent, a console session. */
export type PartnerScope = TwinScope<PartnerOrg> & { readonly via?: ActorVia };

export const orgOf = (p: PartnerRow): PartnerOrg => ({ id: p.id, tenantId: p.tenantId, slug: p.slug, name: p.name, ownerId: p.ownerId, features: partnerFeatures(p) });

/** The principal of the partner session of a request, or undefined. */
export function partnerPrincipal(ctx: RequestContext): { actor: NonNullable<ReturnType<typeof sessionActorOf>>; principal: PartnerPrincipal } | undefined {
  const actor = sessionActorOf(ctx);
  if (actor === undefined || actor.consoleKind !== PARTNER_KIND || actor.principal === undefined) return undefined;
  return { actor, principal: actor.principal as PartnerPrincipal };
}

/** The scope of a member session: the member acts, or the operator of a Log in as session as the owner. */
export function sessionScope(ctx: RequestContext): KindSession<PartnerOrg> | null {
  const found = partnerPrincipal(ctx);
  if (found === undefined) return null;
  const { actor, principal: p } = found;
  const org: PartnerOrg = { id: p.id, tenantId: actor.tenantId, slug: p.slug, name: p.name, ownerId: p.ownerId, features: p.features };
  return { org, actorId: p.operatorId ?? actor.userId, accountId: actor.userId, permissions: new Set(p.leaves) };
}

/** The actor that the audit of a twin write names: the member or the operator, with the channel of the call. */
export function scopeActor(scope: PartnerScope): Actor {
  return { userId: scope.actorId, tenantId: scope.org.tenantId, via: scope.via ?? 'session' };
}

/** The granter of a twin write. */
export function granterOf(scope: PartnerScope): Granter {
  return { actor: scopeActor(scope), held: scope.permissions, operator: scope.operatorView || scope.actorId !== scope.accountId };
}

/** The live partner row of a scope, or 404. */
export async function partnerRow(ctx: RequestContext, scope: PartnerScope): Promise<PartnerRow> {
  const row = await ctx.get(PARTNERS).get(scope.org.tenantId, scope.org.id);
  if (row === null || row.status === 'removed') throw partnerMissing(scope.org.slug);
  return row;
}

/** The console kind `partner`. `partnersProvider` registers it in `CONSOLE_KINDS` of `console`. */
export function partnerKind(app: Container, cfg: PartnersConfig): ConsoleKindDef<PartnerOrg> {
  return {
    kind: PARTNER_KIND,
    prefix: PARTNER_PREFIX,
    operatorPrefix: OPERATOR_PREFIX,
    auth: 'session',
    audience: PARTNER_KIND,
    ...(cfg.host !== undefined ? { host: cfg.host } : {}),
    paths: [`${PARTNER_AUTH_PREFIX}/`, PARTNER_API_PATH],
    leaves: () => app.get(PARTNER_LEAVES).all(),
    session: (ctx) => Promise.resolve(sessionScope(ctx)),
    async org(ctx, slug) {
      const row = await ctx.get(PARTNERS).bySlug(rbacActor(ctx).tenantId, slug);
      return row === null ? null : orgOf(row);
    },
    feature: (org, name) => org.features.includes(name),
    cache: {
      get: <T,>(key: string) => app.get(CACHE).get<T>(key),
      set: (key, value, ttlMs) => app.get(CACHE).set(key, value, ttlMs),
    },
  };
}
