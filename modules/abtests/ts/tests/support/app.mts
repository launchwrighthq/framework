// A test app of `abtests`: auth with visitors and sessions, config with the split keys, and the
// abtests routes, on PGlite. Options add the providers, tables and routes of a peer module.
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { authProvider, authRoutes, authTables, SESSIONS, USERS } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { CONFIG_REGISTRY, configProvider, configTables } from '@launchwrighthq/config';
import { type AnyLwTable, DEFAULT_TENANT_ID, dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_SIZING, MemoryRateStore, RATE_STORE, type RouteTable } from '@launchwrighthq/http';
import { FIXED_SIZING } from '@launchwrighthq/http/testing';
import { type App, CLOCK, type Clock, createApp, type Provider, provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { ABTEST_CATALOG, type AbtestCatalog, abtestsProvider, abtestsRoutes, abtestsTables, defineAbtest, defineAbtests } from '../../src/index.mts';

export const TENANT = DEFAULT_TENANT_ID;
export const SECRET = 'abtests-test-secret-0123456789abcdef-xyz';

/** Two tests of the fixture: `home.hero` with an action goal, `pricing.page` with three groups. */
export const hero = defineAbtest('home.hero', {
  groups: ['plain', 'bold'],
  actions: ['click', 'close'],
  goals: [{ name: 'clicked', action: 'click' }],
  summary: 'The face of the home hero',
});
export const pricing = defineAbtest('pricing.page', { groups: ['a', 'b', 'c'], summary: 'The pricing page layout' });
export const catalog = defineAbtests(hero, pricing);

export interface TestApp {
  app: App;
  request(path: string, init?: RequestInit): Promise<Response>;
  /** A new user and a session token of it. */
  signIn(): Promise<{ userId: string; token: string }>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  abtests?: Record<string, unknown>;
  clock?: Clock;
  catalog?: AbtestCatalog;
  /** The providers of peer modules, after `abtests`. */
  providers?: Provider[];
  /** The tables of peer modules. */
  tables?: AnyLwTable[];
  /** The routes of peer modules. */
  routes?: (app: App) => RouteTable[];
  /** Config sections of peer modules. */
  config?: Record<string, unknown>;
}

/** Boots the app. The tables exist before `config` loads its rows at boot. */
export async function testApp(opts: TestAppOptions = {}): Promise<TestApp> {
  const tests = opts.catalog ?? catalog;
  const project = provider({
    name: 'project',
    requires: ['db'],
    register(app) {
      app.instance(ABTEST_CATALOG, tests);
      app.instance(CONFIG_REGISTRY, tests.registry);
    },
  });
  const db = await snapshotDb({ tables: [...authTables, roles, rolePermissions, userRoles, auditLog, ...configTables, ...abtestsTables, ...(opts.tables ?? [])] });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), project, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider, configProvider, abtestsProvider, ...(opts.providers ?? [])],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      config: { listen: false, refreshMs: 0 },
      auth: { secret: SECRET, methods: { default: 'fake', drivers: { fake: {} } } },
      abtests: { secret: SECRET, surfaces: ['web', 'miniapp'], ...opts.abtests },
      ...opts.config,
    },
  });
  if (opts.clock) app.instance(CLOCK, opts.clock);
  app.instance(HTTP_SIZING, FIXED_SIZING);
  app.instance(RATE_STORE, new MemoryRateStore());
  await app.boot();
  const hono = buildHonoApp(app, [authRoutes(app), abtestsRoutes, ...(opts.routes?.(app) ?? [])]);
  return {
    app,
    request: async (path, init) => hono.request(`https://app.example.com${path}`, init),
    async signIn() {
      const user = await app.get(USERS).create(TENANT, { email: `u${randomBytes(4).toString('hex')}@example.com` });
      const { token } = await app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'test', place: {}, transport: 'bearer' });
      return { userId: user.id, token };
    },
    close: () => app.shutdown(),
  };
}
