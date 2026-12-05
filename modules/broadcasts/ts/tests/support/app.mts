// A test app: every provider that `broadcasts` needs, on PGlite, with a fake `telegram` channel and
// fixed chat ids, the postgres queue, and helpers that make users and run the due jobs. With
// `dataDir` two apps in a row share one database: the second is the first after a restart.
import { randomBytes } from 'node:crypto';
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { authProvider, authTables, USERS } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { type AnyLwTable, DB, type Db, DEFAULT_TENANT_ID, dbProvider } from '@launchwrighthq/db';
import { createTables, snapshotDb, snapshotDbProvider } from '@launchwrighthq/db/testing';
import { type App, createApp, provider, type Provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { NOTIFY, notifyProvider, notifyTables, RECIPIENTS } from '@launchwrighthq/notify';
import { FakeChannel, FakeRecipientResolver } from '@launchwrighthq/notify/testing';
import { QUEUE, queueProvider, queueTables, type Worker } from '@launchwrighthq/queue';
import { rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { BROADCASTS, broadcastsProvider, broadcastsTables, type CampaignService } from '../../src/index.mts';

export const TENANT = DEFAULT_TENANT_ID;
const SEALED = { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') };

export interface TestApp {
  app: App;
  db: Db;
  campaigns: CampaignService;
  /** The fake `telegram` channel. Each app has its own. */
  tg: FakeChannel;
  resolver: FakeRecipientResolver;
  worker: Worker;
  /** Runs the due jobs until none is due, at most `rounds` passes. */
  pump(rounds?: number): Promise<void>;
  /** Runs at most `n` due jobs, one at a time. */
  step(n: number): Promise<void>;
  /** A new active user with a chat id on the fake channel. */
  user(opts?: { locale?: string; email?: string; tenantId?: string }): Promise<string>;
}

export interface TestAppOptions {
  broadcasts?: Record<string, unknown>;
  /** The PGlite folder. With it, `createTables` runs only when `fresh` is true. Without it, the app loads a snapshot. */
  dataDir?: string;
  fresh?: boolean;
  providers?: Provider[];
  tables?: AnyLwTable[];
  register?: (app: App) => void;
  /** Config sections of peer modules. */
  config?: Record<string, unknown>;
}

let seq = 0;

/** A booted app. The caller shuts it down in `afterEach`. */
export async function testApp(opts: TestAppOptions = {}): Promise<TestApp> {
  const tg = new FakeChannel({ capabilities: ['html', 'action'] }, 'telegram');
  const resolver = new FakeRecipientResolver();
  const channels = provider({
    name: 'test-channels',
    requires: ['notify'],
    register(a) {
      a.get(NOTIFY).channels.extend('telegram', () => tg);
      a.singleton(RECIPIENTS, () => resolver);
    },
  });
  const tables = [...queueTables, ...authTables, roles, rolePermissions, userRoles, auditLog, ...notifyTables, ...broadcastsTables, ...(opts.tables ?? [])];
  const snapshot = opts.dataDir === undefined ? [snapshotDbProvider(await snapshotDb({ tables }))] : [];
  const app = createApp({
    providers: [dbProvider, ...snapshot, queueProvider, rbacProvider, auditProvider, secretsProvider, mailProvider, cacheProvider, notifyProvider, channels, authProvider, ...(opts.providers ?? []), broadcastsProvider],
    config: {
      db: { driver: 'pglite', defaultTenant: true, ...(opts.dataDir !== undefined ? { dataDir: opts.dataDir } : {}) },
      queue: { default: 'postgres', outbox: { relay: false }, retention: { enabled: false }, scheduler: { enabled: false } },
      secrets: { default: 'fake', sealed: SEALED },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: 'a-test-secret-that-is-long-enough-1234', methods: { default: 'fake', drivers: { fake: {} } } },
      notify: { digest: { enabled: false }, retention: { enabled: false } },
      broadcasts: { channels: ['telegram'], ...opts.broadcasts },
      ...opts.config,
    },
  });
  opts.register?.(app);
  await app.boot();
  const db = app.get(DB);
  if (opts.dataDir !== undefined && opts.fresh === true) await createTables(db, tables);
  const worker = app.get(QUEUE).worker({ scheduler: false, concurrency: 1 });
  return {
    app,
    db,
    campaigns: app.get(BROADCASTS),
    tg,
    resolver,
    worker,
    async pump(rounds = 50) {
      for (let i = 0; i < rounds && (await worker.runOnce()) > 0; i++);
    },
    async step(n) {
      for (let i = 0; i < n; i++) if ((await worker.runOnce()) === 0) return;
    },
    async user(u = {}) {
      seq += 1;
      const row = await app.get(USERS).create(u.tenantId ?? TENANT, { email: u.email ?? `reader${seq}-${randomBytes(3).toString('hex')}@example.com`, ...(u.locale !== undefined ? { locale: u.locale } : {}) });
      resolver.set({ userId: row.id, addresses: { telegram: [String(1000 + seq)] } });
      return row.id;
    },
  };
}
