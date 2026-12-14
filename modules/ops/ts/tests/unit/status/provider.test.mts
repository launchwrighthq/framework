import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, CLOCK, createApp, jsonLogger, type Provider, provider } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { type FakeQueueDriver, QUEUE, queueProvider, registeredSchedules, standaloneContext } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { OPS_ALERTS, opsProvider } from '../../../src/index.mts';
import { opsTables } from '../../../src/schema.mts';
import {
  OPS_STATUS_EVENTS,
  opsStatusProvider,
  opsStatusSinkProvider,
  STATUS_RETENTION_SCHEDULE,
  statusEventJob,
  statusEvents,
  statusRetentionJob,
  statusTables,
} from '../../../src/status/index.mts';

const silent = jsonLogger({ write: () => undefined });
const STATUS = { chatId: '-1001', botToken: { secret: 'TG_STATUS_TOKEN' } };

const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.shutdown();
});

function statusApp(opsStatus: Record<string, unknown>, extra: Provider[] = []): App {
  const app = createApp({
    providers: [...extra, dbProvider, queueProvider, secretsProvider, opsProvider, opsStatusProvider],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      secrets: { default: 'fake', drivers: { fake: { values: {} } } },
      ops: { alerts: { default: 'fake' } },
      opsStatus: { ...STATUS, ...opsStatus },
    },
    logger: silent,
  });
  apps.push(app);
  return app;
}

async function bootFailure(opsStatus: Record<string, unknown>): Promise<BootError> {
  const err = await Promise.resolve()
    .then(() => statusApp(opsStatus).boot())
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('opsStatusProvider', () => {
  it.each([
    [{ owners: [] }, 'owners'],
    [{ rules: [{ source: 'mail', subject: '([unclosed', severity: 'critical' }] }, 'rules'],
    [{ rules: [{ source: 'mail' }] }, 'rules'],
    [{ uptime: { targets: [{ name: 'api' }] } }, 'uptime'],
    [{ timezone: 'Mars/Olympus' }, 'timezone'],
  ])('fails boot on a bad status config (%#)', async (opsStatus, key) => {
    expect((await bootFailure(opsStatus)).message).toContain(key);
  });

  it('schedules the daily delete of old event rows', async () => {
    await statusApp({}).boot();
    expect(registeredSchedules().find((s) => s.name === STATUS_RETENTION_SCHEDULE)?.def).toBe(statusRetentionJob);
  });

  it('deletes the event rows older than retentionDays', async () => {
    const clock = fakeClock('2026-12-01T00:00:00Z');
    const app = statusApp({ retentionDays: 10 }, [provider({ name: 'test-clock', register: (a) => a.instance(CLOCK, clock) })]);
    await app.boot();
    await createTables(app.get(DB), [...statusTables, ...opsTables]);
    const events = app.get(OPS_STATUS_EVENTS);
    const event = { source: 'probe', key: 'probe.a', severity: 'info', state: 'firing', title: 'old' } as const;
    const routing = { dropped: false, muted: false, held: false, chats: [], quiet: [], folded: [] };
    const old = await events.insert(event, routing);
    const fresh = await events.insert({ ...event, title: 'fresh' }, routing);
    // The row is dated back, not the clock moved on: a clock jump of 10 days runs every minute schedule of the app.
    const elevenDaysAgo = new Date(clock.date().getTime() - 11 * 86_400_000);
    await app.get(DB).update(statusEvents).set({ createdAt: elevenDaysAgo }).where(eq(statusEvents.id, old ?? ''));
    const ctx = standaloneContext({ id: 'j1', kind: statusRetentionJob.kind, attempts: 1, maxAttempts: 3, tenantId: null, container: app, log: silent });
    await statusRetentionJob.handle(undefined, ctx);
    expect(await events.get(old ?? '')).toBeUndefined();
    expect((await events.get(fresh ?? ''))?.event.title).toBe('fresh');
  });
});

describe('opsStatusSinkProvider', () => {
  async function apiApp(): Promise<App> {
    const app = createApp({
      providers: [dbProvider, queueProvider, opsProvider, opsStatusSinkProvider],
      config: { db: { driver: 'pglite' }, queue: { default: 'fake' }, ops: { alerts: { default: 'status' } } },
      logger: silent,
    });
    apps.push(app);
    await app.boot();
    await createTables(app.get(DB), opsTables);
    return app;
  }

  const queued = (app: App) => [...(app.get(QUEUE).driver() as FakeQueueDriver).jobs.values()].map((j) => [j.kind, j.payload]);

  it('carries a raised alert to the status app as a queue job', async () => {
    const app = await apiApp();
    await app.get(OPS_ALERTS).raise({ key: 'api.webhook', severity: 'critical', message: 'webhook failing' });
    expect(queued(app)).toMatchObject([[statusEventJob.kind, { source: 'app', key: 'api.webhook', severity: 'critical', state: 'firing', title: 'webhook failing' }]]);
  });

  it('carries a clear of a raised key as a resolved event', async () => {
    const app = await apiApp();
    await app.get(OPS_ALERTS).raise({ key: 'api.webhook', severity: 'critical', message: 'webhook failing' });
    await app.get(OPS_ALERTS).clear('api.webhook');
    await app.get(OPS_ALERTS).clear('api.never-raised');
    expect(queued(app).map(([, p]) => (p as { state: string }).state)).toEqual(['firing', 'resolved']);
  });
});
