// @launchwrighthq/partners/partner: the server side of the partner console. The pages are in
// `@launchwrighthq/partners/partner/react`.
import { consoleKindRoutes } from '@launchwrighthq/auth';
import { consoleInfo, twinRoutes } from '@launchwrighthq/console';
import { moduleRoutes, type ModuleRouteTable } from '@launchwrighthq/http';
import type { App } from '@launchwrighthq/kernel';
import { PARTNER_KIND } from '../services/partners.mts';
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
 * - Twin routes: `GET` and `POST /v1/partner-console/members`, `PUT` and `DELETE
 *   /v1/partner-console/members/:id` for a member who holds `members.read` or `members.write`, and
 *   the same handlers at `/v1/console/partners/:slug/members` for an operator with `partners.read`
 *   or `partners.write`.
 * - Partner session only: `GET /me`, `GET /sessions`, `POST /sessions/:id/sign-out`,
 *   `POST /sessions/sign-out-others`, `GET` and `PUT /preferences/:key` under `/v1/partner-console`.
 * - The enter, session and sign-out routes of `auth` under `/auth/console/partner`.
 */
export function partnerConsoleRoutes(app: App): ModuleRouteTable[] {
  const twin = twinRoutes(app, { kind: PARTNER_KIND, module: 'partners' }, (t) => {
    t.mountTwin('/members', listMembers, { leaf: 'members.read', operator: 'partners.read' });
    t.mountTwin('/members', addMember, { leaf: 'members.write', operator: 'partners.write' });
    t.mountTwin('/members/:id', updateMember, { leaf: 'members.write', operator: 'partners.write' });
    t.mountTwin('/members/:id', removeMember, { leaf: 'members.write', operator: 'partners.write' });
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
