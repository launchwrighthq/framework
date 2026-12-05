import { DB, dbProvider, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, jsonLogger, provider } from '@launchwrighthq/kernel';
import { type JobContext, queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { type Actor, rbacProvider, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { domains, FakeDnsLookup, RECHECK_DOMAINS_JOB, recheckDomainsJob, TENANCY_DNS, TENANT_DOMAINS, TENANTS, tenancyProvider, tenants } from '../../../src/index.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: DEFAULT_TENANT_ID, via: 'system' };

const tablesProvider = provider({
  name: 'tables',
  requires: ['db'],
  register: () => undefined,
  async boot(app) {
    await createTables(app.get(DB), [tenants, domains, roles, rolePermissions, userRoles]);
  },
});

const QUEUE_CONFIG = { default: 'fake', outbox: { transport: false, relay: false }, retention: { enabled: false } };

const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});

async function boot(tenancy: Record<string, unknown>, withQueue: boolean): Promise<App> {
  const app = createApp({
    providers: [dbProvider, tablesProvider, rbacProvider, ...(withQueue ? [queueProvider] : []), tenancyProvider],
    config: { db: { driver: 'pglite' }, queue: QUEUE_CONFIG, tenancy: { dns: { default: 'fake' }, ...tenancy } },
    env: 'test',
  });
  apps.push(app);
  await app.boot();
  return app;
}

function recheckSchedule() {
  return registeredSchedules().find((s) => s.name === RECHECK_DOMAINS_JOB);
}

describe('tenancy.domains.recheck through the queue module', () => {
  it('boot schedules the job on domains.recheckCron, and a run verifies a domain whose record is in DNS', async () => {
    const app = await boot({ domains: { recheckCron: '*/10 * * * *', recheckLimit: 5 } }, true);
    const s = recheckSchedule();
    expect(s).toMatchObject({ name: 'tenancy.domains.recheck', cron: '*/10 * * * *' });
    expect(s?.def).toBe(recheckDomainsJob);

    const acme = await app.get(TENANTS).create(SYSTEM, { slug: 'acme', name: 'Acme' });
    const shop = await app.get(TENANT_DOMAINS).add(SYSTEM, acme.id, 'shop.acme.org');
    (app.get(TENANCY_DNS).driver() as FakeDnsLookup).set(shop.record.name, [shop.record.value]);

    const lines: Array<Record<string, unknown>> = [];
    const scope = app.createScope();
    const ctx = { container: scope, log: jsonLogger({ write: (l: string) => void lines.push(JSON.parse(l) as Record<string, unknown>) }) } as unknown as JobContext;
    await s?.def.handle(undefined, ctx);
    await scope.dispose();

    const [row] = await app.get(TENANT_DOMAINS).list(SYSTEM, acme.id);
    expect(row?.state).toBe('verified');
    expect(lines.find((l) => l.msg === 'tenancy: custom domains rechecked')).toMatchObject({ checked: 1, verified: 1 });
  });

  it('shutdown removes the schedule', async () => {
    const app = await boot({}, true);
    expect(recheckSchedule()?.cron).toBe('*/5 * * * *');
    apps.splice(0);
    await app.shutdown();
    expect(recheckSchedule()).toBeUndefined();
  });

  it('keeps the schedule for the second app when the first app stops', async () => {
    const first = await boot({}, true);
    await boot({}, true);
    apps.splice(apps.indexOf(first), 1);
    await first.shutdown();
    expect(recheckSchedule()?.cron).toBe('*/5 * * * *');
  });

  it('schedules nothing without the queue provider or with recheckCron false', async () => {
    await boot({}, false);
    expect(recheckSchedule()).toBeUndefined();
    await boot({ domains: { recheckCron: false } }, true);
    expect(recheckSchedule()).toBeUndefined();
  });

  it('a bad cron fails boot with BootError that names the key', async () => {
    const err = await boot({ domains: { recheckCron: 'every day' } }, true).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect((err as BootError).context).toMatchObject({ module: 'tenancy', key: 'tenancy.domains.recheckCron' });
    expect((err as BootError).message).toContain('.env.test');
  });
});
