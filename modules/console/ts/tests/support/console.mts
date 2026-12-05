// A booted app on PGlite with the console routes, seeded roles and a test session guard.
import { apiProvider, apiTables } from '@launchwrighthq/api';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { CONFIG_REGISTRY, configProvider, configTables, defineConfigRegistry, defineFlag, defineFlags, mergeConfigRegistries } from '@launchwrighthq/config';
import { dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_MIDDLEWARE, httpProvider, type Middleware } from '@launchwrighthq/http';
import { type Actor, type App, createApp, jsonLogger, type Provider, provider, z } from '@launchwrighthq/kernel';
import { OWNER_ROLE_ID, RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import type { AnyLwTable } from '@launchwrighthq/db';
import { type ConsoleExtension, consoleProvider, consoleRoutes, consoleTables } from '../../src/index.mts';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';

export const T1 = '0190f0f0-0000-7000-8000-000000000001';
export const T2 = '0190f0f0-0000-7000-8000-000000000002';
export const SYSTEM: Actor = { userId: 'seed', tenantId: T1, via: 'system' };
/** Holds the owner role: every leaf. */
export const OWNER: Actor = { userId: 'u-owner', tenantId: T1, via: 'session' };
/** Holds console.enter, roles.read and console.settings.read in T1. */
export const VIEWER: Actor = { userId: 'u-viewer', tenantId: T1, via: 'session' };
/** Holds roles.read in T1, but not console.enter. */
export const OUTSIDER: Actor = { userId: 'u-outsider', tenantId: T1, via: 'session' };
/** The same user as VIEWER, in another tenant where it holds nothing. */
export const VIEWER_T2: Actor = { userId: 'u-viewer', tenantId: T2, via: 'session' };

export const VIEWER_LEAVES = ['console.enter', 'console.settings.read', 'roles.read'];

export const quiet = jsonLogger({ write: () => undefined });

export const registry = mergeConfigRegistries(
  defineConfigRegistry(
    z.object({
      feed: z.object({
        mode: z.enum(['fast', 'safe']).describe('The feed ranking mode'),
        limit: z.number().int().min(1).describe('Rows per page').meta({ scope: 'tenant' }),
      }),
    }),
    { feed: { mode: 'safe', limit: 20 } },
  ),
  defineFlags(defineFlag('feed.beta', { default: false, scope: 'tenant', summary: 'The feed beta' })),
);

const ACTORS: Record<string, Actor> = {
  [OWNER.userId]: OWNER,
  [VIEWER.userId]: VIEWER,
  [OUTSIDER.userId]: OUTSIDER,
  't2:u-viewer': VIEWER_T2,
};

/** `x-test-user` names an actor and sets `ctx.actor`. `x-test-scopes` narrows it like an API key. */
export const testSession: Middleware = async (ctx, next) => {
  const user = ctx.req.headers.get('x-test-user');
  const actor = user === null ? undefined : ACTORS[user];
  const scopes = ctx.req.headers.get('x-test-scopes');
  if (actor !== undefined) ctx.actor = { id: actor.userId, ...actor, ...(scopes ? { scopes: scopes.split(',') } : {}) };
  return next();
};

export interface TestConsole {
  app: App;
  hono: ReturnType<typeof buildHonoApp>;
  call(user: string | null, path: string, init?: RequestInit): Promise<Response>;
  close(): Promise<void>;
}

export interface BootOptions {
  config?: Record<string, unknown>;
  providers?: Provider[];
  tables?: AnyLwTable[];
  extensions?: ConsoleExtension[];
  seed?: (app: App) => Promise<void>;
}

export async function bootConsole(opts: BootOptions = {}): Promise<TestConsole> {
  const tables: AnyLwTable[] = [roles, rolePermissions, userRoles, auditLog, ...apiTables, ...configTables, ...consoleTables, ...(opts.tables ?? [])];
  const project = provider({
    name: 'project',
    requires: ['db'],
    register(app) {
      app.instance(CONFIG_REGISTRY, registry);
    },
  });
  const db = await snapshotDb({ tables });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), project, httpProvider, fixedSizingProvider, rbacProvider, auditProvider, configProvider, apiProvider, ...(opts.providers ?? []), consoleProvider],
    config: { db: { driver: 'pglite' }, config: { refreshMs: 0, listen: false }, ...opts.config },
    env: 'test',
    logger: quiet,
  });
  await app.boot();
  const rbac = app.get(RBAC);
  await rbac.assign(SYSTEM, OWNER.userId, OWNER_ROLE_ID);
  const viewer = await rbac.createRole(SYSTEM, { slug: 'viewer', label: 'Viewer', tenantId: T1 });
  await rbac.grant(SYSTEM, viewer.id, VIEWER_LEAVES);
  await rbac.assign(SYSTEM, VIEWER.userId, viewer.id, T1);
  const outsider = await rbac.createRole(SYSTEM, { slug: 'outsider', label: 'Outsider', tenantId: T1 });
  await rbac.grant(SYSTEM, outsider.id, ['roles.read']);
  await rbac.assign(SYSTEM, OUTSIDER.userId, outsider.id, T1);
  await opts.seed?.(app);
  app.instance(HTTP_MIDDLEWARE, [...app.get(HTTP_MIDDLEWARE), testSession]);
  const hono = buildHonoApp(app, [consoleRoutes(app, { extensions: opts.extensions ?? [] })]);
  return {
    app,
    hono,
    call: (user, path, init = {}) => {
      const headers = new Headers(init.headers);
      if (user !== null) headers.set('x-test-user', user);
      if (init.body !== undefined) headers.set('content-type', 'application/json');
      return Promise.resolve(hono.request(path, { ...init, headers }));
    },
    close: () => app.shutdown(),
  };
}

export const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method, headers, body: JSON.stringify(body) });
