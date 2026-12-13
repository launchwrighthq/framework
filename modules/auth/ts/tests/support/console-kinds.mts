// A test app with the console kind `partner`: its own cookie, two link kinds, a `login_as` link kind,
// and a resolver that reads which users may enter from `access`.
import { routes } from '@launchwrighthq/http';
import { provider } from '@launchwrighthq/kernel';
import type { FakeClock } from '@launchwrighthq/testing';
import { CONSOLE_KINDS, CONSOLE_LINKS, consoleKindRoutes, type PrincipalQuery, USERS } from '../../src/index.mts';
import { TENANT, type TestApp, testApp } from './app.mts';

export const PARTNER_COOKIE = '__Host-lw_partner';
export const LOGIN_MS = 5 * 60_000;
export const LOGIN_AS_MS = 60_000;
export const LOGIN_AS_IDLE_MS = 60 * 60_000;

/** Who the resolver admits: members by user id with their principal, and operators who may log in as. */
export interface Access {
  members: Map<string, string>;
  operators: Set<string>;
  queries: PrincipalQuery[];
}

/** A route of the audience `default`, the audience of the operator console. */
const operatorTable = routes((r) => {
  r.group({ prefix: '/operator', auth: 'session' }, (g) => {
    g.get('/ping', () => ({ ok: true }));
  });
});

function kindProvider(access: Access) {
  return provider({
    name: 'partner-kind',
    requires: ['auth'],
    register(app) {
      app.get(CONSOLE_KINDS).register({
        name: 'partner',
        session: { cookie: PARTNER_COOKIE, idleMs: 7 * 86_400_000 },
        host: 'app.example.com',
        links: { partner_login: { lifeMs: LOGIN_MS }, partner_login_as: { lifeMs: LOGIN_AS_MS, loginAs: { idleMs: LOGIN_AS_IDLE_MS } } },
        async resolve(query) {
          access.queries.push(query);
          if (query.loginAs) return query.actorId !== null && access.operators.has(query.actorId) ? { id: query.principalId ?? '', leaves: ['all'] } : null;
          const principal = access.members.get(query.userId);
          return principal === undefined ? null : { id: principal, leaves: ['members.read'] };
        },
      });
      app.get(CONSOLE_KINDS).register({ name: 'agency', session: { cookie: '__Host-lw_agency' }, host: 'agency.example.com', links: { agency_login: { lifeMs: LOGIN_MS } } });
    },
  });
}

export interface ConsoleTestApp {
  t: TestApp;
  access: Access;
  owner: string;
  operator: string;
}

/** The app with the kinds `partner` and `agency` mounted at their default prefixes, an owner and an operator. */
export async function consoleApp(clock: FakeClock): Promise<ConsoleTestApp> {
  const access: Access = { members: new Map(), operators: new Set(), queries: [] };
  const t = await testApp({
    clock,
    providers: [kindProvider(access)],
    tables: [operatorTable],
    mount: (app) => [consoleKindRoutes(app, 'partner'), consoleKindRoutes(app, 'agency')],
  });
  const users = t.app.get(USERS);
  const owner = (await users.create(TENANT, { email: 'owner@example.com' })).id;
  const operator = (await users.create(TENANT, { email: 'operator@example.com' })).id;
  access.members.set(owner, 'org-1');
  access.operators.add(operator);
  return { t, access, owner, operator };
}

/** A `partner_login` token of `userId` for principal `org-1`. */
export async function loginToken(t: TestApp, userId: string, mintedBy?: string): Promise<string> {
  const minted = await t.app.get(CONSOLE_LINKS).mint({ tenantId: TENANT, kind: 'partner_login', userId, principalId: 'org-1', ...(mintedBy !== undefined ? { mintedBy } : {}) });
  return minted.token;
}
