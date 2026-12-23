// The tables of `rbac`.
//
// `tenant_id` is nullable in `roles` and `user_roles`: NULL is a global role or a global
// assignment. So these tables use a plain uuid column, not `col.tenantId()` (NOT NULL).
// The rbac service filters on `tenant_id IS NULL OR tenant_id = <tenant>` in each query. The unique
// keys take two NULLs as equal, so the global scope holds one role per slug too.
import { col, table } from '@launchwrighthq/db';
import { index, primaryKey, unique, uuid } from 'drizzle-orm/pg-core';

export const roles = table(
  'rbac',
  'roles',
  {
    id: col.id(),
    /** NULL: a global role. Otherwise the role exists only in this tenant. */
    tenantId: uuid(),
    slug: col.text(),
    label: col.text(),
    createdAt: col.createdAt(),
  },
  (t) => [unique().on(t.tenantId, t.slug).nullsNotDistinct()],
);

export const rolePermissions = table(
  'rbac',
  'role_permissions',
  {
    roleId: col.ref(() => roles.id, { onDelete: 'cascade' }),
    permission: col.text(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const userRoles = table(
  'rbac',
  'user_roles',
  {
    id: col.id(),
    userId: col.text(),
    roleId: col.ref(() => roles.id, { onDelete: 'cascade' }),
    /** NULL: the role applies in every tenant. Otherwise only in this tenant. */
    tenantId: uuid(),
    createdAt: col.createdAt(),
  },
  (t) => [index().on(t.userId), unique().on(t.userId, t.roleId, t.tenantId).nullsNotDistinct()],
);
