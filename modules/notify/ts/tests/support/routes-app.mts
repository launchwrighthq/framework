// An app with the end-user routes of notify on PGlite. A test guard stands in for the session guard
// of `auth`: header `x-test-user` sets the session actor of tenant `TENANT`, and `x-test-device`
// its session device.
import { DB, dbProvider, TENANT_SCOPE, tenantScope } from '@launchwrighthq/db';
import { buildHonoApp, errorBody, HTTP_GUARDS, type HttpGuard, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, CLOCK, type Clock, createApp, jsonLogger, provider, type Provider } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { rbacProvider } from '@launchwrighthq/rbac';
import { notifyProvider, notifyRoutes } from '../../src/index.mts';
import { createNotifyTables } from '../../src/testing/index.mts';

export const TENANT = '00000000-0000-4000-8000-00000000000a';
export const SECRET = 'unsubscribe-secret-of-the-routes-test-0123';

const testSession: HttpGuard = (route) => {
  if (route.auth === undefined || !route.auth.includes('session')) return undefined;
  return {
    enforces: ['auth'],
    middleware: async (ctx, next) => {
      const userId = ctx.req.headers.get('x-test-user');
      if (userId === null) return errorBody(401, 'auth.unauthenticated', 'Sign in first');
      const deviceId = ctx.req.headers.get('x-test-device');
      ctx.actor = { id: userId, userId, tenantId: TENANT, via: 'session', ...(deviceId !== null ? { deviceId } : {}) };
      ctx.container.instance(TENANT_SCOPE, tenantScope(TENANT));
      return next();
    },
  };
};

export interface RoutesApp {
  app: App;
  request(path: string, init?: RequestInit & { user?: string }): Promise<Response>;
}

export async function routesApp(opts: { providers?: Provider[]; clock?: Clock; notify?: Record<string, unknown> } = {}): Promise<RoutesApp> {
  const guards = provider({ name: 'test-guards', register: (app) => app.instance(HTTP_GUARDS, [testSession]) });
  const app = createApp({
    providers: [dbProvider, httpProvider, fixedSizingProvider, queueProvider, rbacProvider, guards, notifyProvider, ...(opts.providers ?? [])],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      notify: { digest: { enabled: false }, retention: { enabled: false }, unsubscribe: { secret: SECRET, baseUrl: 'https://app.example.com' }, ...opts.notify },
    },
    logger: jsonLogger({ write: () => undefined }),
  });
  if (opts.clock) app.instance(CLOCK, opts.clock);
  await app.boot();
  await createQueueTables(app.get(DB));
  await createNotifyTables(app.get(DB));
  const hono = buildHonoApp(app, [notifyRoutes(app)]);
  return {
    app,
    request(path, init = {}) {
      const { user, ...rest } = init;
      const headers = new Headers(rest.headers);
      if (user !== undefined) headers.set('x-test-user', user);
      if (rest.body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json');
      return Promise.resolve(hono.request(`https://app.example.com${path}`, { ...rest, headers }));
    },
  };
}
