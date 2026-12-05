import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { foldRoleGrants, rolePermissions, roles, userRoles } from '../../../src/index.mts';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const FROM = 'user-from';
const INTO = 'user-into';

let db: Db;
let editor: string;
let viewer: string;

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles]);
  const made = await db
    .insert(roles)
    .values([
      { slug: 'editor', label: 'Editor' },
      { slug: 'viewer', label: 'Viewer' },
    ])
    .returning({ id: roles.id, slug: roles.slug });
  editor = made.find((r) => r.slug === 'editor')?.id ?? '';
  viewer = made.find((r) => r.slug === 'viewer')?.id ?? '';
});

afterEach(async () => {
  await db.close();
});

async function grantsOf(userId: string): Promise<Array<{ roleId: string; tenantId: string | null }>> {
  return db.select({ roleId: userRoles.roleId, tenantId: userRoles.tenantId }).from(userRoles).where(eq(userRoles.userId, userId)).orderBy(asc(userRoles.roleId), asc(userRoles.tenantId));
}

describe('foldRoleGrants', () => {
  it('gives the kept user the union of both users grants with no duplicate', async () => {
    await db.insert(userRoles).values([
      { userId: FROM, roleId: editor, tenantId: TENANT },
      { userId: FROM, roleId: viewer, tenantId: null },
      { userId: INTO, roleId: editor, tenantId: TENANT },
    ]);
    expect(await foldRoleGrants(db, FROM, INTO)).toBe(1);
    const expected = [
      { roleId: editor, tenantId: TENANT },
      { roleId: viewer, tenantId: null },
    ].sort((a, b) => a.roleId.localeCompare(b.roleId));
    expect(await grantsOf(INTO)).toEqual(expected);
    expect(await grantsOf(FROM)).toEqual([]);
  });

  it('keeps the same grants when it runs a second time', async () => {
    await db.insert(userRoles).values([{ userId: FROM, roleId: viewer, tenantId: TENANT }]);
    await foldRoleGrants(db, FROM, INTO);
    const once = await grantsOf(INTO);
    expect(await foldRoleGrants(db, FROM, INTO)).toBe(0);
    expect(await grantsOf(INTO)).toEqual(once);
  });
});
