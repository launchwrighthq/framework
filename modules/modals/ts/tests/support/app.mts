// A test app: every provider that `modals` needs, on PGlite, with the modals route mounted, and
// helpers that make a signed-in user or a visitor.
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { authProvider, authTables, SESSIONS, USERS, VISITORS } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { type AnyLwTable, DEFAULT_TENANT_ID, dbProvider } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { buildHonoApp, HTTP_SIZING } from '@launchwrighthq/http';
import { FIXED_SIZING } from '@launchwrighthq/http/testing';
import { type App, CLOCK, type Clock, createApp, type Provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { ratelimitProvider, ratelimitTables } from '@launchwrighthq/ratelimit';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { type ModalEventRequest, modalsProvider, modalsRoutes, modalsTables } from '../../src/index.mts';

export const TENANT = DEFAULT_TENANT_ID;

export interface TestApp {
  app: App;
  /** Posts one event to `POST /v1/modals/events` with the headers of `who`. */
  post(event: Partial<ModalEventRequest>, who?: Caller): Promise<Response>;
  close(): Promise<void>;
}

/** The headers of a caller: a session, a visitor cookie, or nobody. */
export interface Caller {
  headers: Record<string, string>;
}

export const NOBODY: Caller = { headers: {} };

export interface TestAppOptions {
  modals?: Record<string, unknown>;
  ratelimit?: Record<string, unknown>;
  providers?: Provider[];
  tables?: AnyLwTable[];
  config?: Record<string, unknown>;
  clock?: Clock;
  register?: (app: App) => void;
}

/** A booted app with the tables of auth, rbac, audit, ratelimit and modals. */
export async function testApp(opts: TestAppOptions = {}): Promise<TestApp> {
  const db = await snapshotDb({ tables: [...authTables, roles, rolePermissions, userRoles, auditLog, ...ratelimitTables, ...modalsTables, ...(opts.tables ?? [])] });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider, ratelimitProvider, ...(opts.providers ?? []), modalsProvider],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      ratelimit: opts.ratelimit ?? {},
      modals: opts.modals ?? {},
      ...opts.config,
    },
  });
  if (opts.clock !== undefined) app.instance(CLOCK, opts.clock);
  opts.register?.(app);
  app.instance(HTTP_SIZING, FIXED_SIZING);
  await app.boot();
  const hono = buildHonoApp(app, [modalsRoutes(app)]);
  return {
    app,
    post: (event, who = NOBODY) =>
      Promise.resolve(
        hono.request(
          'https://app.example.com/v1/modals/events',
          { method: 'POST', headers: { 'content-type': 'application/json', ...who.headers }, body: JSON.stringify(event) },
          { lwRemoteAddr: '203.0.113.7' },
        ),
      ),
    close: () => app.shutdown(),
  };
}

let seq = 0;

/** A new user with a live bearer session. */
export async function signedIn(t: TestApp, email = `user${++seq}@example.com`): Promise<Caller & { userId: string }> {
  const user = await t.app.get(USERS).create(TENANT, { email });
  const { token } = await t.app.get(SESSIONS).create({ tenantId: TENANT, userId: user.id, method: 'fake', place: { ip: '203.0.113.7' }, transport: 'bearer' });
  return { userId: user.id, headers: { authorization: `Session ${token}` } };
}

/** A new visitor row with its cookie, and the CSRF pair that a request with cookies needs. */
export async function visitor(t: TestApp): Promise<Caller & { visitorId: string }> {
  const value = randomBytes(32).toString('base64url');
  const row = await t.app.get(VISITORS).touch(TENANT, value);
  return { visitorId: row.id, headers: { cookie: `__Host-lw_visitor=${value}; __Host-lw_csrf=csrf-test-token`, 'x-csrf-token': 'csrf-test-token' } };
}

/** A `shown` event of `modal` with a fresh show id. */
export function shownEvent(modal = 'welcome', extra: Partial<ModalEventRequest> = {}): ModalEventRequest {
  return { event: 'shown', showId: crypto.randomUUID(), modal, surface: 'web', ...extra };
}
