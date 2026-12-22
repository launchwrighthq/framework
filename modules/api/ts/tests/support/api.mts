import { AUDIT, auditLog, auditProvider } from '@launchwrighthq/audit';
import { bindRequestTenant, dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_MIDDLEWARE, httpProvider, type Middleware, type RouteTable } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { type Actor, definePermissions, PERMISSIONS, RBAC, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import type { Hono } from 'hono';
import { API_KEYS, apiProvider, apiRoutes, apiTables, buildCatalogue, type Catalogue } from '../../src/index.mts';
import table, { store } from './routes.mts';

export const T1 = '0190f0f0-0000-7000-8000-000000000001';
export const T2 = '0190f0f0-0000-7000-8000-000000000002';
export const SYSTEM: Actor = { userId: 'seed', tenantId: T1, via: 'system' };
/** Holds notes.read, notes.write and notes.publish. */
export const EDITOR: Actor = { userId: 'u-editor', tenantId: T1, via: 'session' };
/** Holds notes.read only. */
export const READER: Actor = { userId: 'u-reader', tenantId: T1, via: 'session' };

export const quiet = jsonLogger({ write: () => undefined });

export interface TestApi {
  app: App;
  hono: Hono;
  catalogue: Catalogue;
  /** An API key of the actor with these scopes. */
  key(actor: Actor, scopes: string[]): Promise<string>;
  close(): Promise<void>;
}

/** A test session: `x-test-user` names EDITOR or READER and sets `ctx.actor`. */
export const testSession: Middleware = async (ctx, next) => {
  const user = ctx.req.headers.get('x-test-user');
  const actor = user === EDITOR.userId ? EDITOR : user === READER.userId ? READER : undefined;
  if (actor !== undefined) ctx.actor = { id: actor.userId, ...actor };
  return next();
};

/** A booted app on PGlite with the fixture routes, the `extra` tables, the api routes and seeded roles. */
export async function bootApi(config: Record<string, unknown> = {}, env = 'test', extra: RouteTable[] = []): Promise<TestApi> {
  store.reset();
  const db = await snapshotDb({ tables: [roles, rolePermissions, userRoles, auditLog, ...apiTables] });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), httpProvider, fixedSizingProvider, rbacProvider, auditProvider, apiProvider],
    config: { db: { driver: 'pglite' }, ...config },
    env,
    logger: quiet,
  });
  await app.boot();
  app.get(PERMISSIONS).register(definePermissions('notes', ['read', 'write', 'publish']));
  const rbac = app.get(RBAC);
  const editor = await rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor', tenantId: T1 });
  await rbac.grant(SYSTEM, editor.id, ['notes.read', 'notes.write', 'notes.publish']);
  await rbac.assign(SYSTEM, EDITOR.userId, editor.id, T1);
  const reader = await rbac.createRole(SYSTEM, { slug: 'reader', label: 'Reader', tenantId: T1 });
  await rbac.grant(SYSTEM, reader.id, ['notes.read']);
  await rbac.assign(SYSTEM, READER.userId, reader.id, T1);
  app.instance(HTTP_MIDDLEWARE, [...app.get(HTTP_MIDDLEWARE), testSession]);
  const catalogue = buildCatalogue([table, ...extra]);
  const hono = buildHonoApp(app, [table, ...extra, apiRoutes(app, catalogue)]);
  return {
    app,
    hono,
    catalogue,
    key: async (actor, scopes) => (await app.get(API_KEYS).create(actor, { name: 'test', scopes })).key,
    close: () => app.shutdown(),
  };
}

/** A middleware that binds `tenantId`, as a request to the host of that tenant does. */
export const tenantHost =
  (tenantId: string): Middleware =>
  async (ctx, next) => {
    bindRequestTenant(ctx.container, tenantId);
    return next();
  };

export const bearer = (key: string, extra: Record<string, string> = {}): Record<string, string> => ({ authorization: `Bearer ${key}`, ...extra });

export const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

export { AUDIT };
