// An app with db (PGlite), queue (postgres driver), secrets, rbac and webhooks, and a fake outside world.
import { type Db, DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { jobs, QUEUE, queueProvider } from '@launchwrighthq/queue';
import { createQueueTables } from '@launchwrighthq/queue/testing';
import { type Actor, RBAC, rbacProvider, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { eq, sql } from 'drizzle-orm';
import { deliveries, WEBHOOKS, WEBHOOKS_IO, type WebhookIo, webhooksProvider, type WebhookService } from '../../src/index.mts';
import { createWebhookTables, recordingFetch } from '../../src/testing/index.mts';

export const TENANT_A = '0190f0f0-0000-7000-8000-00000000000a';
export const TENANT_B = '0190f0f0-0000-7000-8000-00000000000b';
export const SYSTEM_A: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };
export const SEALED = { key: Buffer.alloc(32, 7).toString('base64'), indexKey: Buffer.alloc(32, 9).toString('base64') };

/** A lookup from a fixed table: each name resolves to a public documentation address. */
export const publicLookup: WebhookIo['lookup'] = async (host) => {
  if (host.endsWith('.example') || host.endsWith('.example.com')) return [{ address: '93.184.216.34', family: 4 }];
  if (host === 'internal.example.net') return [{ address: '10.0.0.5', family: 4 }];
  throw new Error(`ENOTFOUND ${host}`);
};

export interface World {
  app: App;
  db: Db;
  webhooks: WebhookService;
  io: WebhookIo & { time: number };
  log: string[];
  /** An actor that holds `leaves` in `tenantId` through a tenant role. */
  member(userId: string, tenantId: string, leaves: string[]): Promise<Actor>;
  /** Runs every due job once. Returns the number of jobs that ran. */
  runJobs(): Promise<number>;
  /** Makes every queued job due now. */
  dueNow(): Promise<void>;
}

export async function world(fetch: WebhookIo['fetch'], webhooks: Record<string, unknown> = {}): Promise<World> {
  const io = {
    // In the future, so a retry that the fake clock schedules is not due for the real clock of the database.
    time: Date.parse('2030-01-01T00:00:00Z'),
    fetch,
    lookup: publicLookup,
    now: () => io.time,
    random: () => 1,
  };
  const log: string[] = [];
  const testIo = provider({ name: 'webhooks-test-io', requires: ['webhooks'], register: (app) => app.singleton(WEBHOOKS_IO, () => io) });
  const app = createApp({
    providers: [dbProvider, queueProvider, secretsProvider, rbacProvider, webhooksProvider, testIo],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'postgres', outbox: { relay: false, transport: false }, retention: { enabled: false } },
      secrets: { default: 'fake', sealed: SEALED },
      webhooks,
    },
    logger: jsonLogger({ write: (line: string) => void log.push(line) }),
  });
  await app.boot();
  const db = app.get(DB);
  await createQueueTables(db);
  await createTables(db, [roles, rolePermissions, userRoles]);
  await createWebhookTables(db);
  const worker = app.get(QUEUE).worker({ concurrency: 4, scheduler: false });
  return {
    app,
    db,
    webhooks: app.get(WEBHOOKS),
    io,
    log,
    async member(userId, tenantId, leaves) {
      const rbac = app.get(RBAC) as RbacStore;
      const system: Actor = { userId: 'system', tenantId, via: 'system' };
      const role = await rbac.createRole(system, { slug: `r-${userId}`, label: userId, tenantId });
      await rbac.grant(system, role.id, leaves);
      await rbac.assign(system, userId, role.id, tenantId);
      return { userId, tenantId };
    },
    runJobs: () => worker.runOnce(),
    async dueNow() {
      await db
        .update(jobs)
        .set({ runAt: sql`now() - interval '1 second'` })
        .where(eq(jobs.state, 'queued'));
    },
  };
}

/** A world on `recordingFetch(answer)`. The caller shuts `app` down in `afterEach`. */
export async function recordingWorld(answer: Parameters<typeof recordingFetch>[0], webhooks: Record<string, unknown> = {}) {
  const fetch = recordingFetch(answer);
  return { ...(await world(fetch, webhooks)), fetch };
}

/** The row of delivery `id`. */
export async function deliveryRow(w: World, id: string) {
  const [row] = await w.db.select().from(deliveries).where(eq(deliveries.id, id));
  return row!;
}
