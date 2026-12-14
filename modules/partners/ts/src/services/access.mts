// The principal resolver of the partner console kind. `auth` runs it at the enter step and on each
// request of a partner session, so it reads the partner and the member again every time: an
// inactive partner, a removed member, or an operator who lost `partners.login_as` gets a bare 401.
import type { ConsolePrincipal, PrincipalQuery, PrincipalResolver } from '@launchwrighthq/auth';
import type { RbacService } from '@launchwrighthq/rbac';
import type { PartnerRow } from '../schema.mts';
import type { PartnerLeafRegistry } from './leaves.mts';
import type { MemberService } from './members.mts';
import type { PartnerService } from './partners.mts';

/** The operator leaf that Log in as and the sign-in link need. */
export const LOGIN_AS_LEAF = 'partners.login_as';

/** What a partner session acts for. */
export interface PartnerPrincipal extends ConsolePrincipal {
  leaves: string[];
  slug: string;
  name: string;
  ownerId: string;
  role: 'owner' | 'member';
  memberId: string | null;
  /** The operator of a Log in as session, else null. */
  operatorId: string | null;
  /** The feature switches that are on, such as `broadcasts`. */
  features: string[];
}

export interface ResolverDeps {
  partners: PartnerService;
  members: MemberService;
  leaves: PartnerLeafRegistry;
  rbac: RbacService;
}

/** The feature switch of the Campaigns pages, the campaign routes and the spend. */
export const CAMPAIGNS_FEATURE = 'campaigns';

/** The feature switches of a partner that are on, by the names that pages and twin routes use. */
export function partnerFeatures(p: PartnerRow): string[] {
  const on: Array<[boolean, string]> = [
    [p.broadcastsEnabled, 'broadcasts'],
    [p.paymentsVisible, 'payments'],
    [p.apiEnabled, 'api'],
    [p.landingBuilder, 'landing-builder'],
    [p.botsEnabled, 'bots'],
    [p.campaignsEnabled, CAMPAIGNS_FEATURE],
  ];
  return on.flatMap(([enabled, name]) => (enabled ? [name] : []));
}

/** The resolver. `deps` is read at each call, so it may come from the container after boot. */
export function partnerResolver(deps: () => ResolverDeps): PrincipalResolver<PartnerPrincipal> {
  return async (query: PrincipalQuery): Promise<PartnerPrincipal | null> => {
    if (query.principalId === null) return null;
    const d = deps();
    const partner = await d.partners.get(query.tenantId, query.principalId);
    if (partner === null || partner.status !== 'active') return null;
    const base = { id: partner.id, slug: partner.slug, name: partner.name, ownerId: partner.ownerId, features: partnerFeatures(partner) };
    const every = [...d.leaves.all()];
    if (query.loginAs) {
      if (query.actorId === null || query.userId !== partner.ownerId) return null;
      const held = await d.rbac.permissionsOf(query.actorId, query.tenantId);
      return held.has(LOGIN_AS_LEAF) ? { ...base, leaves: every, role: 'owner', memberId: null, operatorId: query.actorId } : null;
    }
    if (query.userId === partner.ownerId) return { ...base, leaves: every, role: 'owner', memberId: null, operatorId: null };
    const member = await d.members.live(partner.id, query.userId);
    if (member === null) return null;
    return { ...base, leaves: d.leaves.setOf(member.permissions), role: 'member', memberId: member.id, operatorId: null };
  };
}
