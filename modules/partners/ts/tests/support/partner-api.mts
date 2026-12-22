// A test app of the partner API: the app of `app.mts` with `partnerApiProvider`, its tables, a fake
// clock, the console and partner console routes with the API twin routes, the partner API routes, and
// the routes of `api` with the operator catalogue. The operator console answers on CONSOLE_HOST,
// so `/mcp` answers there for an operator and on PARTNER_HOST for a partner.
import { API_KEYS, apiRoutes, buildCatalogue } from '@launchwrighthq/api';
import { AUTH, AUTH_METHODS, type FakeMethod } from '@launchwrighthq/auth';
import { consoleRoutes } from '@launchwrighthq/console';
import { bindRequestTenant, DB, type Db } from '@launchwrighthq/db';
import { snapshotDb } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_MIDDLEWARE, type Middleware, type RouteEntry, type RouteTable } from '@launchwrighthq/http';
import { type App, CLOCK, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/kernel/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { PARTNER_API, PARTNER_API_ACCESS, PARTNER_API_KEYS, partnerApiProvider, partnerApiRoutes } from '../../src/api/index.mts';
import { partnersConsole } from '../../src/console/index.mts';
import { PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS, partnersRoutes, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';
import { APP_HOST, appConfig, appProviders, appTables, Jar, PARTNER_HOST, SYSTEM, TENANT, tokenOf } from './app.mts';

export { APP_HOST, PARTNER_HOST, SYSTEM, TENANT } from './app.mts';
export const CONSOLE_HOST = 'console.example.com';
export const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';

export interface CallInit {
  method?: string;
  json?: unknown;
  host?: string;
  /** `Authorization: Bearer <bearer>`. */
  bearer?: string;
  /** A bearer session of the app audience. */
  token?: string;
  jar?: Jar;
  headers?: Record<string, string>;
}

export interface ApiApp {
  app: App;
  /** Every route of the app. */
  routes: readonly RouteEntry[];
  db: Db;
  clock: FakeClock;
  call(path: string, init?: CallInit): Promise<Response>;
  /** One JSON-RPC message to `POST /mcp` of a host. */
  rpc(host: string, bearer: string | undefined, method: string, params?: Record<string, unknown>): Promise<{ status: number; body: any; res: Response }>;
  signUp(subject: string): Promise<{ userId: string; token: string }>;
  grant(userId: string, leaves: string[]): Promise<void>;
  /** A partner with its API switch on. */
  partner(ownerId: string, slug?: string): Promise<PartnerRow>;
  member(partner: PartnerRow, userId: string, leaves: string[]): Promise<string>;
  /** A partner API key that acts as `personId`. */
  key(partner: PartnerRow, personId: string, access?: 'read' | 'write'): Promise<string>;
  /** A partner console session of a user. */
  session(userId: string): Promise<Jar>;
  /** An API key of `api` for an operator with these scopes. */
  operatorKey(userId: string, scopes: string[]): Promise<string>;
  /** Binds `tenantId` to every later request, as the host of that tenant does. */
  onHostOf(tenantId: string): void;
  close(): Promise<void>;
}

let roleSeq = 0;

function routeTables(app: App): { tables: RouteTable[]; operator: RouteTable[] } {
  const api = app.get(PARTNER_API);
  const operator = [partnersRoutes, consoleRoutes(app, { extensions: [partnersConsole] }), ...partnerConsoleRoutes(app), ...partnerApiRoutes(app).filter((t) => t !== api.table)];
  return { tables: [...operator, api.table], operator };
}

export async function apiApp(opts: { start?: string } = {}): Promise<ApiApp> {
  const db = await snapshotDb({ tables: appTables });
  const config = appConfig();
  const app = createApp({
    providers: [...appProviders(db), partnerApiProvider],
    config: { ...config, console: { ...(config.console as object), host: CONSOLE_HOST } },
    env: 'test',
    logger: jsonLogger({ write: () => undefined }),
  });
  const clock = fakeClock(opts.start ?? '2026-03-02T10:00:00Z');
  app.instance(CLOCK, clock);
  let hostTenant: string | undefined;
  const tenantHost: Middleware = async (ctx, next) => {
    if (hostTenant !== undefined) bindRequestTenant(ctx.container, hostTenant);
    return next();
  };
  await app.boot();
  app.instance(HTTP_MIDDLEWARE, [tenantHost, ...(app.has(HTTP_MIDDLEWARE) ? app.get(HTTP_MIDDLEWARE) : [])]);
  const { tables, operator } = routeTables(app);
  const hono = buildHonoApp(app, [...tables, apiRoutes(app, buildCatalogue(operator))]);
  const call: ApiApp['call'] = async (path, init = {}) => {
    const headers = new Headers({ ...init.jar?.headers(), ...init.headers });
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    if (init.bearer !== undefined) headers.set('authorization', `Bearer ${init.bearer}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    const res = await hono.request(`https://${init.host ?? APP_HOST}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    return init.jar ? init.jar.take(res) : res;
  };
  let rpcId = 0;
  const out: ApiApp = {
    app,
    routes: tables.flatMap((table) => table.routes),
    db: app.get(DB),
    clock,
    call,
    async rpc(host, bearer, method, params = {}) {
      rpcId += 1;
      const res = await call('/mcp', { host, json: { jsonrpc: '2.0', id: rpcId, method, params }, ...(bearer !== undefined ? { bearer } : {}) });
      const text = await res.clone().text();
      return { status: res.status, body: text === '' ? null : JSON.parse(text), res };
    },
    async signUp(subject) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const origin = `https://${APP_HOST}`;
      const res = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' });
      if (res.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
      return { userId: res.user.id, token: res.token };
    },
    async grant(userId, leaves) {
      roleSeq += 1;
      const rbac = app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: `api-role-${roleSeq}`, label: `Api ${roleSeq}`, tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, TENANT);
    },
    async partner(ownerId, slug = 'acme') {
      const made = await app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name: `Partner ${slug}` }, SYSTEM);
      return app.get(PARTNER_API_ACCESS).set(made, { enabled: true }, SYSTEM);
    },
    async member(partner, userId, leaves) {
      const added = await app.get(PARTNER_MEMBERS).add(partner, { account: userId, permissions: leaves }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held: new Set(leaves) });
      return added.row.id;
    },
    async key(partner, personId, access = 'write') {
      const made = await app.get(PARTNER_API_KEYS).create(partner, { name: `Key of ${personId.slice(0, 6)}`, access }, { actor: { userId: personId, tenantId: TENANT }, personId, any: false });
      return made.key;
    },
    async session(userId) {
      const link = await app.get(PARTNER_SIGN_IN).forUser(TENANT, userId);
      const jar = new Jar();
      await call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token: tokenOf(link.url) }, jar });
      return jar;
    },
    async operatorKey(userId, scopes) {
      return (await app.get(API_KEYS).create({ userId, tenantId: TENANT, via: 'session' }, { name: 'operator', scopes })).key;
    },
    onHostOf: (tenantId) => void (hostTenant = tenantId),
    close: () => app.shutdown(),
  };
  return out;
}
