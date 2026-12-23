// Export, erasure, restore and the purge job over a project table of `tenant: true`, whose queries
// need an ambient tenant. The callers run outside a tenant: a command, or a job without one.
import { acrossTenants, col, currentTenant, DB, type Db, runInTenantFrame, table, withDeleted } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_USER_DATA_HOOKS, authTables, USER_DATA_SERVICE, UserDataService, USERS } from '../../../src/index.mts';
import { erasurePurgeJob } from '../../../src/jobs/erasure-purge.job.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const DAY = 86_400_000;
const GRACE_DAYS = 30;
const OTHER_TENANT = '0190f0f0-0000-7000-8000-0000000000bb';

const diaries = table('journal', 'diaries', { id: col.id(), userId: col.text(), body: col.text().personal() }, { tenant: true, softDelete: true });

let t: TestApp;
let db: Db;
let clock: ReturnType<typeof fakeClock>;
let ids: { ann: string; bob: string };
let service: UserDataService;
let hookTenants: Array<string | undefined>;

async function writer(tenantId: string, email: string): Promise<string> {
  const { id } = await t.app.get(USERS).create(tenantId, { email });
  await acrossTenants('seed two tenants', () => db.insert(diaries).values({ tenantId, userId: id, body: `diary of ${email}` }));
  return id;
}

const rows = () => acrossTenants('read two tenants', () => db.select().from(withDeleted(diaries)));

beforeEach(async () => {
  clock = fakeClock('2026-05-01T10:00:00Z');
  t = await testApp({ clock });
  db = t.app.get(DB);
  await createTables(db, [diaries]);
  hookTenants = [];
  const hooks = t.app.get(AUTH_USER_DATA_HOOKS);
  const seen = async (): Promise<undefined> => void hookTenants.push(currentTenant());
  hooks.register({ module: 'diaries', order: 90, export: seen, erase: seen, restore: seen });
  service = new UserDataService({ db, hooks, clock, graceDays: GRACE_DAYS, tables: () => [...authTables, diaries] });
  ids = { ann: await writer(TENANT, 'ann@example.com'), bob: await writer(OTHER_TENANT, 'bob@example.com') };
});
afterEach(async () => {
  await t.close();
});

describe('UserDataService on a tenant table', () => {
  it('exports the rows of the user as the tenant of the user', async () => {
    const out = await service.exportUser(ids.bob);
    expect(out.tables.journal_diaries?.map((r) => r.body)).toEqual(['diary of bob@example.com']);
    expect(hookTenants).toEqual([OTHER_TENANT]);
  });

  it('erases and restores the rows of the user and leaves the other tenant whole', async () => {
    expect((await service.eraseUser(ids.bob)).tables.journal_diaries).toBe(1);
    const deleted = (await rows()).filter((r) => r.deletedAt !== null);
    expect(deleted.map((r) => r.userId)).toEqual([ids.bob]);
    expect(await service.restoreUser(ids.bob)).toEqual({ userId: ids.bob, rows: 1 });
    expect((await rows()).every((r) => r.deletedAt === null)).toBe(true);
    expect(hookTenants).toEqual([OTHER_TENANT, OTHER_TENANT]);
  });

  it('deletes the rows of the user at once with hard and leaves the other tenant whole', async () => {
    expect((await service.eraseUser(ids.bob, { hard: true })).deleted).toEqual({ auth_users: 1, journal_diaries: 1 });
    expect((await rows()).map((r) => [r.userId, r.deletedAt])).toEqual([[ids.ann, null]]);
    expect(hookTenants).toEqual([OTHER_TENANT]);
  });
});

describe('auth.erasure_purge', () => {
  it('purges the deleted rows of every tenant in a job without a tenant', async () => {
    await service.eraseUser(ids.ann);
    await service.eraseUser(ids.bob);
    await clock.advance((GRACE_DAYS + 1) * DAY);
    const container = createContainer();
    container.instance(USER_DATA_SERVICE, service);
    const lines: Array<Record<string, unknown>> = [];
    const log = jsonLogger({ clock, write: (line) => void lines.push(JSON.parse(line) as Record<string, unknown>) });
    await runInTenantFrame(() => erasurePurgeJob.handle(undefined, { container, log } as unknown as Parameters<typeof erasurePurgeJob.handle>[1]));
    expect(lines).toEqual([expect.objectContaining({ msg: 'auth.erasure_purge.done', rows: 2, users: 2 })]);
    expect(await rows()).toEqual([]);
  });
});
