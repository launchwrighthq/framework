// A test app of `referrals` on PGlite: queue, auth with the fake method and visitors, and the
// referrals provider. Helpers sign a user up through `AUTH`, make visitors and record events.
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { AUTH, AUTH_METHODS, authProvider, authTables, type FakeMethod, type Place, type SignInRequest, VISITORS } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, type Db, dbProvider, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { type App, CLOCK, type Clock, createApp, type EventDef } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { paymentsProvider, paymentsTables } from '@launchwrighthq/payments';
import { outboxEvents, queueProvider, queueTables } from '@launchwrighthq/queue';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { asc, eq } from 'drizzle-orm';
import { referralsProvider, referralsTables } from '../../src/index.mts';

export const TENANT = DEFAULT_TENANT_ID;

export interface TestApp {
  app: App;
  db: Db;
  /** A new visitor row and its cookie value. */
  visitor(): Promise<{ id: string; cookie: string }>;
  /** Signs a new identity up through `AUTH.signIn`, with the visitor cookie and the place of the request. */
  signUp(subject: string, opts?: { cookie?: string; place?: Place }): Promise<string>;
  /** The payloads of the outbox rows of `event`, oldest first: the events that committed. */
  events<T>(event: EventDef<T>): Promise<T[]>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  referrals?: Record<string, unknown>;
  clock?: Clock;
  /** Adds the `payments` module with this config. */
  payments?: Record<string, unknown>;
  register?: (app: App) => void;
}

/** Boots the app. */
export async function testApp(opts: TestAppOptions = {}): Promise<TestApp> {
  const db = await snapshotDb({ tables: [...queueTables, ...authTables, roles, rolePermissions, userRoles, auditLog, ...referralsTables, ...(opts.payments === undefined ? [] : paymentsTables)] });
  const app = createApp({
    providers: [dbProvider, snapshotDbProvider(db), queueProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, authProvider, referralsProvider, ...(opts.payments === undefined ? [] : [paymentsProvider])],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      referrals: { ...opts.referrals },
      ...(opts.payments === undefined ? {} : { payments: opts.payments }),
    },
  });
  if (opts.clock) app.instance(CLOCK, opts.clock);
  opts.register?.(app);
  await app.boot();
  return {
    app,
    db: app.get(DB),
    async visitor() {
      const cookie = randomBytes(32).toString('base64url');
      const row = await app.get(VISITORS).touch(TENANT, cookie);
      return { id: row.id, cookie };
    },
    async signUp(subject, o = {}) {
      const token = (app.get(AUTH_METHODS).method('fake') as FakeMethod).issue({ subject });
      const req: SignInRequest = {
        tenantId: TENANT,
        locale: 'en',
        origin: 'https://app.example.com',
        linkUrl: 'https://app.example.com/auth/magic-link/{token}',
        callbackUrl: 'https://app.example.com/auth/oidc/fake/callback',
        place: o.place ?? {},
        ...(o.cookie !== undefined ? { visitorCookie: o.cookie } : {}),
      };
      const out = await app.get(AUTH).signIn('fake', { token }, req);
      return out.user.id;
    },
    async events<T>(event: EventDef<T>): Promise<T[]> {
      const rows = await app.get(DB).select({ payload: outboxEvents.payload }).from(outboxEvents).where(eq(outboxEvents.name, event.name)).orderBy(asc(outboxEvents.occurredAt));
      return rows.map((r) => r.payload as T);
    },
    close: () => app.shutdown(),
  };
}
