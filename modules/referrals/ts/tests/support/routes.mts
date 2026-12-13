// The app routes of `referrals` on the test Postgres of lw test: http, auth with the fake method,
// the referrals provider and its routes. A user signs in through `AUTH` with a bearer session, and
// `request` sends that session. With `ratelimit`, the module binds its policies in a memory store.
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { AUTH, AUTH_METHODS, authProvider, authTables, type FakeMethod, users } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, type Db, dbProvider, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { buildHonoApp, httpProvider } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp, jsonLogger, type Provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { queueProvider, queueTables } from '@launchwrighthq/queue';
import { ratelimitProvider } from '@launchwrighthq/ratelimit';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { eq } from 'drizzle-orm';
import { afterEach } from 'vitest';
import { referralsProvider, referralsRoutes, referralsTables } from '../../src/index.mts';

export const TENANT = DEFAULT_TENANT_ID;
export const ORIGIN = 'https://app.example.com';

/** The worker database of the file, with the tables of the app. Call it at the top of the file. */
export function routesDb(): ReturnType<typeof committedDb> {
  return committedDb({ tables: [...queueTables, ...authTables, roles, rolePermissions, userRoles, auditLog, ...referralsTables] });
}

export interface RoutesApp {
  app: App;
  db: Db;
  /** Signs a new user up and gives the user id and the bearer session token. */
  signUp(subject: string, opts?: { name?: string }): Promise<{ userId: string; token: string }>;
  /** A request to the app; `token` sends `Authorization: Session <token>`. */
  request(path: string, init?: RequestInit & { token?: string; json?: unknown }): Promise<Response>;
}

export interface RoutesAppOptions {
  referrals?: Record<string, unknown>;
  /** True: the `ratelimit` module binds the policies. */
  ratelimit?: boolean;
  /** Runs after `createApp` and before boot, for example to bind `REWARD_KINDS`. */
  register?: (app: App) => void;
}

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

/** Boots an app on the worker database at `url`. */
export async function routesApp(url: string, opts: RoutesAppOptions = {}): Promise<RoutesApp> {
  const providers: Provider[] = [dbProvider, httpProvider, fixedSizingProvider, queueProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider, referralsProvider];
  if (opts.ratelimit === true) providers.push(ratelimitProvider);
  const app = createApp({
    providers,
    config: {
      db: { driver: 'pg', url, defaultTenant: true },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      referrals: { sweepCron: null, rewards: { foldEveryMs: null }, ...opts.referrals },
      ...(opts.ratelimit === true ? { ratelimit: { store: 'memory' } } : {}),
    },
    logger: jsonLogger({ write: () => undefined }),
  });
  opts.register?.(app);
  await app.boot();
  apps.push(app);
  const hono = buildHonoApp(app, [referralsRoutes]);
  const db = app.get(DB);
  return {
    app,
    db,
    async signUp(subject, o = {}) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const out = await app.get(AUTH).signIn('fake', { token }, { tenantId: TENANT, locale: 'en', origin: ORIGIN, linkUrl: `${ORIGIN}/l/{token}`, callbackUrl: `${ORIGIN}/cb`, place: {}, transport: 'bearer' });
      if (out.kind !== 'session') throw new Error(`the fake sign-in of ${subject} asked for a second factor`);
      if (o.name !== undefined) await db.update(users).set({ displayName: o.name }).where(eq(users.id, out.user.id));
      return { userId: out.user.id, token: out.token };
    },
    request(path, init = {}) {
      const { token, json, ...rest } = init;
      const headers = new Headers(rest.headers);
      if (token !== undefined) headers.set('authorization', `Session ${token}`);
      if (json !== undefined) headers.set('content-type', 'application/json');
      return Promise.resolve(hono.request(`${ORIGIN}${path}`, { ...rest, headers, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) }));
    },
  };
}
