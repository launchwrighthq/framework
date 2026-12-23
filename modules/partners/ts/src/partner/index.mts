// @launchwrighthq/partners/partner: the server side of the partner console. The pages are in
// `@launchwrighthq/partners/partner/react`.
import { consoleKindRoutes } from '@launchwrighthq/auth';
import { consoleInfo, twinRoutes } from '@launchwrighthq/console';
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import type { App } from '@launchwrighthq/kernel';
import { mountApiTwins } from '../api/http/keys.mts';
import { PARTNER_API } from '../api/tokens.mts';
import { mountBotTwins } from '../http/bots.mts';
import { mountBroadcastTwins } from '../http/broadcasts-routes.mts';
import { mountBuilderTwins } from '../http/builder.mts';
import { mountCampaignTwins } from '../http/campaigns-routes.mts';
import { mountDeliveryTwins } from '../http/deliveries.mts';
import { mountDomainTwins } from '../http/domains.mts';
import { mountEventTwins } from '../http/events.mts';
import { mountGoalTwins } from '../http/goals.mts';
import { mountIntegrationTwins } from '../http/integrations.mts';
import { mountLandingTwins } from '../http/landings.mts';
import { mountLinkPageTwins } from '../http/link-page.mts';
import { mountLinkTwins } from '../http/links.mts';
import { mountOverviewTwins } from '../http/overview.mts';
import { mountPaymentTwins } from '../http/payments.mts';
import { mountRealtimeTwins } from '../http/realtime.mts';
import { withdrawPartnerRequest } from '../http/requests.mts';
import { getSettlements, quoteSettlement, requestSettlement } from '../http/settlements.mts';
import { mountTagTwins } from '../http/tags.mts';
import { mountUserTwins } from '../http/users.mts';
import { PARTNER_DOMAINS } from '../services/domains-tokens.mts';
import { PARTNER_KIND } from '../services/partners.mts';
import { PARTNER_REQUEST_KINDS } from '../services/payouts-setup.mts';
import { addMember, listMembers, removeMember, updateMember } from './http/members.mts';
import { getPreference, listSessions, partnerMeEndpoint, putPreference, signOutOthers, signOutSession } from './http/session.mts';
import { PARTNER_PREFIX } from './services/kind.mts';

export { addedSchema, type AddedMemberView, rosterRowSchema, type RosterRowView, rosterSchema, type RosterView } from './http/members.mts';
export { type PartnerSessionView, sessionSchema } from './http/session.mts';
export {
  granterOf,
  OPERATOR_PREFIX,
  orgOf,
  PARTNER_AUTH_PREFIX,
  PARTNER_PREFIX,
  partnerKind,
  type PartnerOrg,
  partnerPrincipal,
  type PartnerScope,
  scopeActor,
  sessionScope,
} from './services/kind.mts';

/**
 * The route tables of the partner console. Call it after `app.boot()`.
 * - Twin routes under `/v1/partner-console` for a member with the leaf of the page, and the same
 *   handlers at `/v1/console/partners/:slug` for an operator with `partners.read` or
 *   `partners.write`: `/members`, `/overview`, `/links` and `/links/:id/page`, `/campaigns`,
 *   `/goals`, `/events`, `/users`, `/bots` (switch `bots`), `/broadcasts` (switch `broadcasts`),
 *   `/payments` (switch `payments`), `/settlements` with its quote and request, and
 *   `/requests/:id/withdraw`, `/integrations`, `/deliveries`, `/tags`, `/domains` when
 *   `partners.domains` is set, and with `partnerApiProvider`
 *   `/api-access`, `/api-keys`, `/apps` and `/api-docs`. An operator reads the money pages and
 *   never requests or withdraws. An operator who adds or changes a member needs
 *   `partners.login_as` too, because the member link signs in to the partner.
 * - Partner session only: `GET /me`, `GET /sessions`, `POST /sessions/:id/sign-out`,
 *   `POST /sessions/sign-out-others`, `GET` and `PUT /preferences/:key` under `/v1/partner-console`.
 * - The enter, session and sign-out routes of `auth` under `/auth/console/partner`.
 */
export function partnerConsoleRoutes(app: App): ModuleRouteTable[] {
  const twin = twinRoutes(app, { kind: PARTNER_KIND, module: 'partners' }, (t) => {
    t.mountTwin('/members', listMembers, { leaf: 'members.read', operator: 'partners.read' });
    t.mountTwin('/members', addMember, { leaf: 'members.write', operator: ['partners.write', 'partners.login_as'] });
    t.mountTwin('/members/:id', updateMember, { leaf: 'members.write', operator: ['partners.write', 'partners.login_as'] });
    t.mountTwin('/members/:id', removeMember, { leaf: 'members.write', operator: 'partners.write' });
    mountOverviewTwins(t);
    mountRealtimeTwins(t);
    mountLinkTwins(t);
    mountLinkPageTwins(t);
    mountBuilderTwins(t);
    mountLandingTwins(t);
    mountBotTwins(t);
    mountCampaignTwins(t);
    mountGoalTwins(t);
    mountEventTwins(t);
    mountUserTwins(t);
    mountBroadcastTwins(t);
    mountPaymentTwins(t);
    t.mountTwin('/settlements', getSettlements, { leaf: 'settlements.read', operator: 'partners.read' });
    t.mountTwin('/settlements/quote', quoteSettlement, { leaf: 'settlements.write', operator: 'partners.read' });
    t.mountTwin('/settlements', requestSettlement, { leaf: 'settlements.write', operator: 'partners.read' });
    t.mountTwin('/requests/:id/withdraw', withdrawPartnerRequest, { leaf: app.get(PARTNER_REQUEST_KINDS).partnerLeaves(), operator: 'partners.read' });
    mountIntegrationTwins(t);
    mountDeliveryTwins(t);
    mountTagTwins(t);
    if (app.has(PARTNER_DOMAINS)) mountDomainTwins(t);
    if (app.has(PARTNER_API)) mountApiTwins(t);
  });
  const info = consoleInfo(app);
  const own = moduleRoutes('partners', (r) => {
    r.api({ version: 'v1', name: 'partners.kind' }, (v) => {
      v.group({ prefix: PARTNER_PREFIX, auth: ['session'], audience: PARTNER_KIND }, (a) => {
        a.get('/me', partnerMeEndpoint(info), { id: 'partners.kind.me' });
        a.get('/sessions', listSessions, { id: 'partners.kind.sessions.list' });
        a.post('/sessions/sign-out-others', signOutOthers, { id: 'partners.kind.sessions.sign-out-others' });
        a.post('/sessions/:id/sign-out', signOutSession, { id: 'partners.kind.sessions.sign-out' });
        a.get('/preferences/:key', getPreference, { id: 'partners.kind.preferences.get' });
        a.put('/preferences/:key', putPreference, { id: 'partners.kind.preferences.put' });
      });
    });
  });
  return [twin, own, consoleKindRoutes(app, PARTNER_KIND)];
}
