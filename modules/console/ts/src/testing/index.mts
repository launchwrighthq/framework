// @launchwrighthq/console/testing: a booted console on PGlite for the tests of a module that gives
// console endpoints. The routes are those of `consoleRoutes(app, { extensions })`, so a test
// checks the route table, the permission gate, the input check and the audit row together.
import { apiProvider, apiTables } from '@launchwrighthq/api';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { CONFIG_REGISTRY, configProvider, configTables, defineConfigRegistry } from '@launchwrighthq/config';
import { type AnyLwTable, dbProvider, TENANT_SCOPE, tenantScope } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_MIDDLEWARE, httpProvider, type Middleware, type ModuleRouteTable } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type Actor, type App, createApp, jsonLogger, type Provider, provider, z } from '@launchwrighthq/kernel';
import { OWNER_ROLE_ID, RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { consoleProvider } from '../provider.mts';
import { type ConsoleExtension, consoleRoutes } from '../routes.mts';
import { consoleTables } from '../schema.mts';

export const T1 = '0190f0f0-0000-7000-8000-000000000001';
export const T2 = '0190f0f0-0000-7000-8000-000000000002';
/** The seed actor: a system actor holds every leaf. */
export const SYSTEM: Actor = { userId: 'seed', tenantId: T1, via: 'system' };
/** The user that holds the owner role in every tenant. */
export const OWNER_USER = 'u-owner';

/** The user of a call: a user id in T1, or a user id and a tenant. null: no actor. */
export type TestCaller = string | { userId: string; tenantId: string } | null;

export interface ConsoleTestOptions {
  config?: Record<string, unknown>;
  /** The providers of the module under test and of the modules it needs, besides db, http, rbac, audit, config, api and console. */
  providers?: Provider[];
  /** The tables of those modules. The rbac, audit, api, config and console tables are always made. */
  tables?: AnyLwTable[];
  extensions?: ConsoleExtension[];
  /** Runs after boot and before the routes are built. */
  seed?: (app: App) => Promise<void>;
}

export interface ConsoleTest {
  app: App;
  /** The route table of `consoleRoutes(app, { extensions })`: each entry has `id`, `method` and `path`. */
  routes: ModuleRouteTable;
  /** Sends a request to the console routes as `user`, with `content-type: application/json` when a body is given. */
  call(user: TestCaller, path: string, init?: RequestInit): Promise<Response>;
  /** Gives `userId` a new role with these leaves in `tenantId` (default T1). */
  grant(userId: string, leaves: string[], tenantId?: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * `x-test-user` and `x-test-tenant` set `ctx.actor` (a session actor) and bind the tenant scope of
 * the request, the way the `auth` session guard does. `x-test-scopes` narrows it like an API key.
 */
const testSession: Middleware = async (ctx, next) => {
  const userId = ctx.req.headers.get('x-test-user');
  if (userId !== null) {
    const tenantId = ctx.req.headers.get('x-test-tenant') ?? T1;
    const scopes = ctx.req.headers.get('x-test-scopes');
    ctx.actor = { id: userId, userId, tenantId, via: 'session', ...(scopes ? { scopes: scopes.split(',') } : {}) };
    ctx.container.instance(TENANT_SCOPE, tenantScope(tenantId));
  }
  return next();
};

let roleSeq = 0;

/** Boots the app on PGlite, gives `OWNER_USER` the owner role and builds the console routes. */
export async function bootConsoleTest(opts: ConsoleTestOptions = {}): Promise<ConsoleTest> {
  const tables: AnyLwTable[] = [roles, rolePermissions, userRoles, auditLog, ...apiTables, ...configTables, ...consoleTables, ...(opts.tables ?? [])];
  const project = provider({
    name: 'project',
    requires: ['db'],
    register(app) {
      app.instance(CONFIG_REGISTRY, defineConfigRegistry(z.object({}), {}));
    },
  });
  const db = await snapshotDb({ tables });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), project, httpProvider, fixedSizingProvider, rbacProvider, auditProvider, configProvider, apiProvider, ...(opts.providers ?? []), consoleProvider],
    config: { db: { driver: 'pglite' }, config: { refreshMs: 0, listen: false }, ...opts.config },
    env: 'test',
    logger: jsonLogger({ write: () => undefined }),
  });
  await app.boot();
  const rbac = app.get(RBAC);
  await rbac.assign(SYSTEM, OWNER_USER, OWNER_ROLE_ID);
  await opts.seed?.(app);
  app.instance(HTTP_MIDDLEWARE, [...app.get(HTTP_MIDDLEWARE), testSession]);
  const routes = consoleRoutes(app, { extensions: opts.extensions ?? [] });
  const hono = buildHonoApp(app, [routes]);
  return {
    app,
    routes,
    call(user, path, init = {}) {
      const headers = new Headers(init.headers);
      if (user !== null) {
        headers.set('x-test-user', typeof user === 'string' ? user : user.userId);
        if (typeof user !== 'string') headers.set('x-test-tenant', user.tenantId);
      }
      if (init.body !== undefined) headers.set('content-type', 'application/json');
      return Promise.resolve(hono.request(path, { ...init, headers }));
    },
    async grant(userId, leaves, tenantId = T1) {
      roleSeq += 1;
      const role = await rbac.createRole(SYSTEM, { slug: `test-role-${roleSeq}`, label: `Test ${roleSeq}`, tenantId });
      await rbac.grant(SYSTEM, role.id, leaves);
      await rbac.assign(SYSTEM, userId, role.id, tenantId);
    },
    close: () => app.shutdown(),
  };
}

/** A request init with a JSON body. */
export const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method, headers, body: JSON.stringify(body) });
