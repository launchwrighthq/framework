// RbacStore on the real Postgres of lw test: parallel writes on a pool keep one row per unique key.
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, createPermissionRegistry, foldRoleGrants, OWNER_ROLE_ID, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '../../../src/index.mts';

const worker = await committedDb({ tables: [roles, rolePermissions, userRoles] });
const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const SYSTEM: Actor = { userId: 'system', tenantId: TENANT, via: 'system' };
const PARALLEL = Array.from({ length: 8 });

let db: Db;
let rbac: RbacStore;
let emitted: string[];

beforeEach(async () => {
  db = await createDb({ driver: 'pg', url: worker.url });
  emitted = [];
  rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions]), { events: { emit: async (event) => void emitted.push(event.name) } });
});

afterEach(async () => {
  await db.close();
});

/** Resolves once a statement of this database waits on a lock. */
async function untilOneWaits(): Promise<void> {
  const waiting = async (): Promise<number> => {
    const res = (await db.execute(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)) as unknown as { rows: Array<{ n: number }> };
    return res.rows[0]?.n ?? 0;
  };
  while ((await waiting()) === 0);
}

describe('RbacStore on Postgres', () => {
  it.each([undefined, TENANT])('creates one role from parallel calls with one slug, in tenant %s', async (tenantId) => {
    const input = { slug: 'editor', label: 'Editor', ...(tenantId ? { tenantId } : {}) };
    const all = await Promise.allSettled(PARALLEL.map(() => rbac.createRole(SYSTEM, input)));
    expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const codes = all.flatMap((r) => (r.status === 'rejected' ? [(r.reason as { code?: string }).code] : []));
    expect(new Set(codes)).toEqual(new Set(['rbac.role.exists']));
    expect(await db.$count(roles)).toBe(1);
  });

  it.each([undefined, TENANT])('assigns a role once from parallel calls, with one event, in tenant %s', async (tenantId) => {
    await rbac.ensureOwnerRole();
    await Promise.all(PARALLEL.map(() => rbac.assign(SYSTEM, 'u1', OWNER_ROLE_ID, tenantId)));
    expect(await db.$count(userRoles)).toBe(1);
    expect(emitted).toEqual(['rbac.role_assigned']);
  });

  it('folds the grants of a user while another call assigns the same role to the kept user', async () => {
    await rbac.assign(SYSTEM, 'from', OWNER_ROLE_ID, TENANT);
    let folding: Promise<number> | undefined;
    await db.transaction(async (tx) => {
      await rbac.assign(SYSTEM, 'into', OWNER_ROLE_ID, TENANT, { tx });
      folding = db.transaction((other) => foldRoleGrants(other, 'from', 'into'));
      await untilOneWaits();
    });
    expect(await folding).toBe(0);
    expect(await db.$count(userRoles, eq(userRoles.userId, 'into'))).toBe(1);
    expect(await db.$count(userRoles)).toBe(1);
  });
});
