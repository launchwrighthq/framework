// A test app of `partners` on PGlite: auth with the fake method, rbac, audit, cache, config, api,
// console, referrals, approvals and partners, with the app routes, the console routes and the partner console
// routes mounted. The partner console answers on PARTNER_HOST, the rest on APP_HOST.
import { randomBytes } from 'node:crypto';
import { apiProvider, apiTables } from '@launchwrighthq/api';
import { approvalsProvider, requests } from '@launchwrighthq/approvals';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { AUTH, AUTH_METHODS, authProvider, authTables, type FakeMethod, users } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { CONFIG_REGISTRY, configProvider, configTables, defineConfigRegistry } from '@launchwrighthq/config';
import { consoleProvider, consoleRoutes, consoleTables } from '@launchwrighthq/console';
import { DB, type Db, dbProvider, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type Actor, type App, CLOCK, type Clock, createApp, jsonLogger, type Provider, provider, z } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { queueProvider, queueTables } from '@launchwrighthq/queue';
import { RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { referralsProvider, referralsTables } from '@launchwrighthq/referrals';
import { secretsProvider } from '@launchwrighthq/secrets';
import { eq } from 'drizzle-orm';
import { partnersConsole } from '../../src/console/index.mts';
import { PARTNER_MEMBERS, PARTNERS, partnersProvider, partnersRoutes, partnersTables, type PartnerRow } from '../../src/index.mts';
import { partnerConsoleRoutes } from '../../src/partner/index.mts';

export const TENANT = DEFAULT_TENANT_ID;
export const PARTNER_HOST = 'partners.example.com';
export const APP_HOST = 'app.example.com';
export const PARTNER_COOKIE = '__Host-lw_partner';
/** The seed actor of rbac writes. */
export const SYSTEM: Actor = { userId: 'seed', tenantId: TENANT, via: 'system' };

const project = provider({
  name: 'project',
  requires: ['db'],
  register(app) {
    app.instance(CONFIG_REGISTRY, defineConfigRegistry(z.object({}), {}));
  },
});

export interface PartnersAppOptions {
  clock?: Clock;
  partners?: Record<string, unknown>;
  /** Leaves a provider out by name, for example `referrals`. */
  without?: string;
  register?: (app: App) => void;
  /** Providers after `partnersProvider`, such as the registrations of a sample product. */
  providers?: Provider[];
}

/** The providers of the app, in boot order. */
export function appProviders(db: Db): Provider[] {
  return [
    dbProvider,
    snapshotDbProvider(db),
    project,
    httpProvider,
    fixedSizingProvider,
    queueProvider,
    rbacProvider,
    auditProvider,
    configProvider,
    secretsProvider,
    mailProvider,
    cacheProvider,
    apiProvider,
    authProvider,
    referralsProvider,
    approvalsProvider,
    consoleProvider,
    partnersProvider,
  ];
}

export function appConfig(partners: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    db: { driver: 'pglite', defaultTenant: true },
    config: { refreshMs: 0, listen: false },
    queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
    secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
    mail: { default: 'fake', from: 'App <noreply@example.com>' },
    cache: { default: 'memory' },
    auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
    referrals: { sweepCron: null, rewards: { foldEveryMs: null, recoverEveryMs: null } },
    console: { routes: { auth: 'session' } },
    partners: { host: PARTNER_HOST, money: { ledgerEveryMs: null }, ...partners },
  };
}

export const appTables = [...queueTables, ...authTables, roles, rolePermissions, userRoles, auditLog, ...configTables, ...apiTables, ...consoleTables, ...referralsTables, requests, ...partnersTables];

/** Creates the app and boots it. */
export async function bootApp(opts: PartnersAppOptions = {}): Promise<App> {
  const db = await snapshotDb({ tables: appTables });
  const app = createApp({
    providers: [...appProviders(db).filter((p) => p.name !== opts.without), ...(opts.providers ?? [])],
    config: appConfig(opts.partners),
    env: 'test',
    logger: jsonLogger({ write: () => undefined }),
  });
  if (opts.clock) app.instance(CLOCK, opts.clock);
  opts.register?.(app);
  await app.boot();
  return app;
}

/** A cookie jar: keeps `Set-Cookie` values and sends `Cookie` and the CSRF header. */
export class Jar {
  readonly cookies = new Map<string, string>();

  take(res: Response): Response {
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (/Max-Age=0(;|$)/.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  headers(): Record<string, string> {
    if (!this.cookies.has('__Host-lw_csrf')) this.cookies.set('__Host-lw_csrf', 'csrf-test-token');
    return { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'x-csrf-token': this.cookies.get('__Host-lw_csrf') ?? '' };
  }
}

export interface Call {
  method?: string;
  json?: unknown;
  host?: string;
  /** A bearer session of the app audience. */
  token?: string;
  jar?: Jar;
}

export interface PartnersApp {
  app: App;
  db: Db;
  /** Sends a request. The host defaults to APP_HOST. */
  call(path: string, init?: Call): Promise<Response>;
  /** Signs a user up through the fake method: the user id and a bearer session token of the app audience. */
  signUp(subject: string, opts?: { name?: string; email?: string }): Promise<{ userId: string; token: string }>;
  /** Gives the user a role with these operator leaves. */
  grant(userId: string, leaves: string[]): Promise<void>;
  /** A partner owned by `ownerId`. */
  partner(ownerId: string, slug?: string): Promise<PartnerRow>;
  /** Adds a member through the service, as the owner. */
  member(partner: PartnerRow, userId: string, permissions: string[]): Promise<string>;
  /** Spends a sign-in token on the partner host: the jar holds the partner cookie on success. */
  enter(token: string, jar?: Jar): Promise<{ jar: Jar; res: Response }>;
  close(): Promise<void>;
}

let roleSeq = 0;

/** The token in the fragment of a sign-in URL. */
export function tokenOf(url: string | null): string {
  const m = /#t=([A-Za-z0-9_-]+)$/.exec(url ?? '');
  if (m?.[1] === undefined) throw new Error(`no sign-in token in ${url}`);
  return m[1];
}

export async function partnersApp(opts: PartnersAppOptions = {}): Promise<PartnersApp> {
  const app = await bootApp(opts);
  const hono = buildHonoApp(app, [partnersRoutes, consoleRoutes(app, { extensions: [partnersConsole] }), ...partnerConsoleRoutes(app)]);
  const db = app.get(DB);
  const call: PartnersApp['call'] = async (path, init = {}) => {
    const headers = new Headers(init.jar?.headers());
    if (init.token !== undefined) headers.set('authorization', `Session ${init.token}`);
    if (init.json !== undefined) headers.set('content-type', 'application/json');
    const res = await hono.request(`https://${init.host ?? APP_HOST}${path}`, {
      method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
      headers,
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
    return init.jar ? init.jar.take(res) : res;
  };
  return {
    app,
    db,
    call,
    async signUp(subject, o = {}) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const origin = `https://${APP_HOST}`;
      const out = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin, linkUrl: `${origin}/l/{token}`, callbackUrl: `${origin}/cb`, place: {}, transport: 'bearer' });
      if (out.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
      const set = { ...(o.name !== undefined ? { displayName: o.name } : {}), ...(o.email !== undefined ? { email: o.email } : {}) };
      if (Object.keys(set).length > 0) await db.update(users).set(set).where(eq(users.id, out.user.id));
      return { userId: out.user.id, token: out.token };
    },
    async grant(userId, leaves) {
      roleSeq += 1;
      const rbac = app.get(RBAC);
      const role = await rbac.createRole(SYSTEM, { slug: `test-role-${roleSeq}`, label: `Test ${roleSeq}`, tenantId: TENANT });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, TENANT);
    },
    partner: (ownerId, slug = 'acme') => app.get(PARTNERS).create({ tenantId: TENANT, ownerId, slug, name: `Partner ${slug}` }, SYSTEM),
    async member(partner, userId, permissions) {
      const out = await app.get(PARTNER_MEMBERS).add(partner, { account: userId, permissions }, { actor: { userId: partner.ownerId, tenantId: TENANT }, held: new Set(permissions) });
      return out.row.id;
    },
    async enter(token, jar = new Jar()) {
      const res = await call('/auth/console/partner/enter', { host: PARTNER_HOST, json: { token }, jar });
      return { jar, res };
    },
    close: () => app.shutdown(),
  };
}
