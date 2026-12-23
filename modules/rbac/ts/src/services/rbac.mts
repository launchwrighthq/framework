// Roles, grants and assignments.
import { and, asc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type EventBus, LaunchwrightError } from '@launchwrighthq/kernel';
import { permissionsGranted, permissionsRevoked, roleAssigned, roleCreated, roleDeleted, roleUnassigned, roleUpdated } from '../events.mts';
import { rolePermissions, roles, userRoles } from '../schema.mts';
import { assertKnown, type PermissionRegistry } from './registry.mts';

/** Who acts: `Actor` of the kernel. A system actor holds every leaf. */
export type { Actor };

/** The roles of a user in one scope and the union of their leaves. */
export interface Grants {
  /** Sorted by slug. */
  roles: Role[];
  permissions: Set<string>;
}

export interface Role {
  id: string;
  slug: string;
  label: string;
  /** null: a global role. */
  tenantId: string | null;
  /** The leaves of the role. The owner role holds every leaf of the registry. */
  permissions: string[];
}

export interface NewRole {
  slug: string;
  label: string;
  /** The tenant of the role. Absent: a global role. */
  tenantId?: string;
}

/** What `updateRole` changes. */
export interface RolePatch {
  label: string;
}

export interface RbacService {
  /** True when the actor holds `p` in `tenantId` (default: the actor's tenant). Throws `rbac.permission.unknown` for an unknown leaf. */
  can(actor: Actor, p: string, tenantId?: string): Promise<boolean>;
  /** Adds leaves to a role. The actor needs `roles.write` and every leaf in `perms`. */
  grant(actor: Actor, roleId: string, perms: string[], opts?: WriteOptions): Promise<void>;
  /** Removes leaves from a role. The actor needs `roles.write` and every leaf in `perms`. */
  revoke(actor: Actor, roleId: string, perms: string[], opts?: WriteOptions): Promise<void>;
  /** Gives a role to a user, in one tenant or (no `tenantId`, global role) in all. The actor needs `roles.assign` and every leaf of the role. */
  assign(actor: Actor, userId: string, roleId: string, tenantId?: string, opts?: WriteOptions): Promise<void>;
  /** Takes a role back. The same rule as `assign`. */
  unassign(actor: Actor, userId: string, roleId: string, tenantId?: string, opts?: WriteOptions): Promise<void>;
  /**
   * Reads only. The role and the leaves of it that the actor does not hold in the tenant of the
   * assignment (`tenantId`, default the actor's tenant). It does not ask for `roles.assign`, so a
   * flow with its own gate, such as an invite, can refuse an escalation. Undefined for an unknown
   * role and for a role of another tenant.
   */
  assignCheck(actor: Actor, roleId: string, tenantId?: string): Promise<{ role: Role; missing: string[] } | undefined>;
  /**
   * Creates a role. The actor needs `roles.write` in the tenant of the role. A slug that its tenant,
   * or the global scope, has already gives `rbac.role.exists`.
   */
  createRole(actor: Actor, role: NewRole, opts?: WriteOptions): Promise<Role>;
  /**
   * Changes the label of a role and writes the audit row `roles.update` when `audit` is installed.
   * The slug, the leaves and the assignments stay. Refuses the owner role (`rbac.role.reserved`).
   * The actor needs `roles.write` in the tenant of the role. The same label writes nothing.
   */
  updateRole(actor: Actor, roleId: string, patch: RolePatch, opts?: WriteOptions): Promise<Role>;
  /** The roles and the leaves of a user in `tenantId`, with the rule of `rolesOf`, in one join query. */
  grantsOf(userId: string, tenantId?: string): Promise<Grants>;
  /** The roles of a user in `tenantId`: global assignments and the assignments in that tenant. No `tenantId`: global assignments only. */
  rolesOf(userId: string, tenantId?: string): Promise<Role[]>;
  /** The leaves of a user in `tenantId`, with the same rule as `rolesOf`. Leaves that the registry does not know are left out. */
  permissionsOf(userId: string, tenantId?: string): Promise<Set<string>>;
  /**
   * The leaves of each user in `userIds`, with the rule of `permissionsOf`, in two reads for any
   * number of users. A user without a role gets an empty set.
   */
  permissionsOfMany(userIds: readonly string[], tenantId?: string): Promise<Map<string, Set<string>>>;
  /** The global roles and the roles of `tenantId` (default: the actor's tenant), sorted by slug. The actor needs `roles.read` there. */
  listRoles(actor: Actor, tenantId?: string): Promise<Role[]>;
  /** One role, or undefined. The actor needs `roles.read` in the tenant of the role (the actor's tenant for a global role). */
  getRole(actor: Actor, roleId: string): Promise<Role | undefined>;
  /**
   * The assignments of a role in `tenantId` (default: the actor's tenant): global assignments and
   * the assignments in that tenant, sorted by user id. The actor needs `roles.read` there.
   */
  roleMembers(actor: Actor, roleId: string, tenantId?: string): Promise<RoleMember[]>;
  /**
   * Deletes a role, its grants and its assignments, and writes the audit row `roles.delete` when
   * `audit` is installed. Refuses the owner role (`rbac.role.reserved`). The actor needs
   * `roles.write` in the tenant of the role and every leaf of the role. A role that a user still
   * holds needs `force` (`rbac.role.assigned`).
   */
  deleteRole(actor: Actor, roleId: string, opts?: { force?: boolean } & WriteOptions): Promise<void>;
}

/** One assignment of a role. */
export interface RoleMember {
  userId: string;
  roleId: string;
  /** null: a global assignment, in every tenant. */
  tenantId: string | null;
}

/**
 * The part of the `audit` log that rbac writes to. `rbacProvider` gives the `AUDIT` binding of
 * `@launchwrighthq/audit` when that module is installed.
 */
export interface RbacAuditSink {
  record(
    input: { actor: Actor; action: string; entity: string; entityId: string; before: unknown; after: unknown; tenantId: string },
    opts?: { db?: Db },
  ): Promise<unknown>;
}

export interface RbacStoreOptions {
  /** The audit log, or undefined when `audit` is not installed. Read at each audited write. */
  audit?: () => RbacAuditSink | undefined;
  /** The bus that gets the events of `events.mts`. Each emit joins the transaction of its change. */
  events?: Pick<EventBus, 'emit'>;
}

/** The id of the `owner` role. The owner holds every leaf. It has no rows in `rbac_role_permissions`. */
export const OWNER_ROLE_ID = '00000000-0000-0000-0000-000000000001';
export const OWNER_SLUG = 'owner';

const SLUG = /^[a-z][a-z0-9-]{1,31}$/;

type RoleRow = typeof roles.$inferSelect;

function denied(code: string, message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError(code, message, { context });
}

/** `tenant_id IS NULL`, or `tenant_id IS NULL OR tenant_id = <tenant>`. */
function inScope(column: typeof roles.tenantId | typeof userRoles.tenantId, tenantId: string | undefined | null): SQL {
  const global = isNull(column);
  return tenantId ? (or(global, eq(column, tenantId)) as SQL) : global;
}

/** The rbac service on the project database. `rbacProvider` binds it under `RBAC`. */
export class RbacStore implements RbacService {
  constructor(
    protected readonly db: Db,
    protected readonly registry: PermissionRegistry,
    protected readonly opts: RbacStoreOptions = {},
  ) {}

  async can(actor: Actor, p: string, tenantId?: string): Promise<boolean> {
    assertKnown(this.registry, [p]);
    return (await this.held(actor, tenantId ?? actor.tenantId)).has(p);
  }

  async grant(actor: Actor, roleId: string, perms: string[], opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).grant(actor, roleId, perms);
    const role = await this.editableRole(actor, roleId, perms, 'grant');
    if (perms.length === 0) return;
    await this.db.transaction(async (tx) => {
      const added = await tx
        .insert(rolePermissions)
        .values([...new Set(perms)].map((permission) => ({ roleId: role.id, permission })))
        .onConflictDoNothing()
        .returning({ permission: rolePermissions.permission });
      if (added.length > 0) await this.opts.events?.emit(permissionsGranted, { roleId: role.id, permissions: added.map((r) => r.permission) }, { tx });
    });
  }

  async revoke(actor: Actor, roleId: string, perms: string[], opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).revoke(actor, roleId, perms);
    const role = await this.editableRole(actor, roleId, perms, 'revoke');
    if (perms.length === 0) return;
    await this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(rolePermissions)
        .where(and(eq(rolePermissions.roleId, role.id), inArray(rolePermissions.permission, perms)))
        .returning({ permission: rolePermissions.permission });
      if (removed.length > 0) await this.opts.events?.emit(permissionsRevoked, { roleId: role.id, permissions: removed.map((r) => r.permission) }, { tx });
    });
  }

  async assign(actor: Actor, userId: string, roleId: string, tenantId?: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).assign(actor, userId, roleId, tenantId);
    if (roleId === OWNER_ROLE_ID) await this.ensureOwnerRole();
    const { role, tenant } = await this.assignable(actor, roleId, tenantId, 'assign');
    await this.db.transaction(async (tx) => {
      const added = await tx.insert(userRoles).values({ userId, roleId: role.id, tenantId: tenant }).onConflictDoNothing().returning({ id: userRoles.id });
      if (added.length > 0) await this.opts.events?.emit(roleAssigned, { userId, roleId: role.id, tenantId: tenant }, { tx });
    });
  }

  async unassign(actor: Actor, userId: string, roleId: string, tenantId?: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).unassign(actor, userId, roleId, tenantId);
    const { role, tenant } = await this.assignable(actor, roleId, tenantId, 'unassign');
    const tenantFilter = tenant ? eq(userRoles.tenantId, tenant) : isNull(userRoles.tenantId);
    await this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(userRoles)
        .where(and(eq(userRoles.userId, userId), eq(userRoles.roleId, role.id), tenantFilter))
        .returning({ id: userRoles.id });
      if (removed.length > 0) await this.opts.events?.emit(roleUnassigned, { userId, roleId: role.id, tenantId: tenant }, { tx });
    });
  }

  async assignCheck(actor: Actor, roleId: string, tenantId?: string): Promise<{ role: Role; missing: string[] } | undefined> {
    const [row] = await this.db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    const tenant = tenantId ?? actor.tenantId;
    if (!row || (row.tenantId !== null && row.tenantId !== tenant)) return undefined;
    const [role] = await this.withLeaves([row]);
    if (!role) return undefined;
    const held = await this.held(actor, tenant);
    return { role, missing: role.permissions.filter((p) => !held.has(p)) };
  }

  async createRole(actor: Actor, input: NewRole, opts: WriteOptions = {}): Promise<Role> {
    if (opts.tx) return withTx(this, opts.tx).createRole(actor, input);
    if (!SLUG.test(input.slug)) {
      throw denied('rbac.role.slug', `Role slug "${input.slug}" is malformed. Use 2 to 32 characters: a lower case letter, then letters, digits or "-".`, {
        slug: input.slug,
      });
    }
    if (input.slug === OWNER_SLUG) {
      throw denied('rbac.role.reserved', `Role slug "${OWNER_SLUG}" is reserved for the owner role.`, { slug: input.slug });
    }
    const held = await this.held(actor, input.tenantId);
    this.require(held, 'roles.write', actor, input.tenantId ?? null);
    const tenantId = input.tenantId ?? null;
    const created = await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(roles).values({ slug: input.slug, label: input.label, tenantId }).onConflictDoNothing().returning();
      if (!row) throw denied('rbac.role.exists', `A role "${input.slug}" exists in this scope.`, { slug: input.slug, tenantId });
      await this.opts.events?.emit(roleCreated, { roleId: row.id, slug: row.slug, tenantId: row.tenantId }, { tx });
      return { id: row.id, slug: row.slug, label: row.label, tenantId: row.tenantId, permissions: [] };
    });
    return created;
  }

  async updateRole(actor: Actor, roleId: string, patch: RolePatch, opts: WriteOptions = {}): Promise<Role> {
    if (opts.tx) return withTx(this, opts.tx).updateRole(actor, roleId, patch);
    if (roleId === OWNER_ROLE_ID) throw denied('rbac.role.reserved', 'The owner role cannot be changed.', { roleId });
    const found = await this.findRole(roleId);
    this.require(await this.held(actor, found.tenantId), 'roles.write', actor, found.tenantId);
    const own = and(eq(roles.id, roleId), found.tenantId === null ? isNull(roles.tenantId) : eq(roles.tenantId, found.tenantId));
    const row = await this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(roles).where(own).for('update');
      if (!before) throw denied('rbac.role.missing', `No role with id ${roleId}.`, { roleId });
      if (before.label === patch.label) return before;
      await tx.update(roles).set({ label: patch.label }).where(own);
      const { slug, tenantId } = before;
      await this.opts.audit?.()?.record(
        {
          actor,
          action: 'roles.update',
          entity: 'roles',
          entityId: roleId,
          before: { slug, label: before.label, tenantId },
          after: { slug, label: patch.label, tenantId },
          tenantId: tenantId ?? actor.tenantId,
        },
        { db: tx },
      );
      await this.opts.events?.emit(roleUpdated, { roleId, slug, tenantId, label: patch.label }, { tx });
      return { ...before, label: patch.label };
    });
    const leaves = await this.leavesOf([roleId]);
    return { id: row.id, slug: row.slug, label: row.label, tenantId: row.tenantId, permissions: leaves.get(roleId) ?? [] };
  }

  async grantsOf(userId: string, tenantId?: string): Promise<Grants> {
    const held = (await this.grantRoles([userId], tenantId)).get(userId) ?? new Map<string, Role>();
    const list = [...held.values()].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    return { roles: list, permissions: new Set(list.flatMap((r) => r.permissions)) };
  }

  async rolesOf(userId: string, tenantId?: string): Promise<Role[]> {
    return (await this.grantsOf(userId, tenantId)).roles;
  }

  async permissionsOf(userId: string, tenantId?: string): Promise<Set<string>> {
    return (await this.grantsOf(userId, tenantId)).permissions;
  }

  async permissionsOfMany(userIds: readonly string[], tenantId?: string): Promise<Map<string, Set<string>>> {
    const out = new Map(userIds.map((id) => [id, new Set<string>()]));
    if (out.size === 0) return out;
    for (const [userId, held] of await this.grantRoles([...out.keys()], tenantId)) {
      const leaves = out.get(userId);
      if (leaves === undefined) continue;
      for (const role of held.values()) for (const p of role.permissions) leaves.add(p);
    }
    return out;
  }

  async listRoles(actor: Actor, tenantId?: string): Promise<Role[]> {
    const tenant = tenantId ?? actor.tenantId;
    this.require(await this.held(actor, tenant), 'roles.read', actor, tenant);
    const rows = await this.db.select().from(roles).where(inScope(roles.tenantId, tenant)).orderBy(asc(roles.slug));
    return this.withLeaves(rows);
  }

  async getRole(actor: Actor, roleId: string): Promise<Role | undefined> {
    const [row] = await this.db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!row) return undefined;
    const tenant = row.tenantId ?? actor.tenantId;
    this.require(await this.held(actor, tenant), 'roles.read', actor, tenant);
    const [role] = await this.withLeaves([row]);
    return role;
  }

  async roleMembers(actor: Actor, roleId: string, tenantId?: string): Promise<RoleMember[]> {
    const tenant = tenantId ?? actor.tenantId;
    this.require(await this.held(actor, tenant), 'roles.read', actor, tenant);
    const role = await this.findRole(roleId);
    if (role.tenantId !== null && role.tenantId !== tenant) return [];
    const rows = await this.db
      .select({ userId: userRoles.userId, roleId: userRoles.roleId, tenantId: userRoles.tenantId })
      .from(userRoles)
      .where(and(eq(userRoles.roleId, roleId), inScope(userRoles.tenantId, tenant)))
      .orderBy(asc(userRoles.userId), asc(userRoles.tenantId));
    return rows;
  }

  async deleteRole(actor: Actor, roleId: string, opts: { force?: boolean } & WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).deleteRole(actor, roleId, { ...opts, tx: undefined });
    if (roleId === OWNER_ROLE_ID) {
      throw denied('rbac.role.reserved', 'The owner role cannot be deleted.', { roleId });
    }
    const role = await this.findRole(roleId);
    const held = await this.held(actor, role.tenantId);
    this.require(held, 'roles.write', actor, role.tenantId);
    const leaves = (await this.leavesOf([role.id])).get(role.id) ?? [];
    const missing = leaves.filter((p) => !held.has(p));
    if (missing.length > 0) {
      throw denied('rbac.delete.not-held', `User ${actor.userId} cannot delete role "${role.slug}": they do not hold ${missing.join(', ')}.`, {
        userId: actor.userId,
        roleId,
        missing,
      });
    }
    await this.db.transaction(async (tx) => {
      const members = await tx.$count(userRoles, eq(userRoles.roleId, role.id));
      if (members > 0 && opts.force !== true) {
        throw denied('rbac.role.assigned', `Role "${role.slug}" has ${members} assignment(s). Take it back first, or delete with force.`, {
          roleId,
          members,
        });
      }
      await tx.delete(roles).where(eq(roles.id, role.id));
      await this.opts.audit?.()?.record(
        {
          actor,
          action: 'roles.delete',
          entity: 'roles',
          entityId: role.id,
          before: { slug: role.slug, label: role.label, tenantId: role.tenantId, permissions: leaves, members },
          after: null,
          tenantId: role.tenantId ?? actor.tenantId,
        },
        { db: tx },
      );
      await this.opts.events?.emit(roleDeleted, { roleId: role.id, slug: role.slug, tenantId: role.tenantId }, { tx });
    });
  }

  /** Creates the owner role row when it is missing. `assign` calls it for `OWNER_ROLE_ID`. */
  async ensureOwnerRole(opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).ensureOwnerRole();
    await this.db.insert(roles).values({ id: OWNER_ROLE_ID, tenantId: null, slug: OWNER_SLUG, label: 'Owner' }).onConflictDoNothing();
  }

  /** The leaves of the actor in `tenantId`. No `tenantId`: global assignments only. */
  protected async held(actor: Actor, tenantId: string | undefined | null): Promise<Set<string>> {
    if (actor.via === 'system') return new Set(this.registry.all());
    return this.permissionsOf(actor.userId, tenantId ?? undefined);
  }

  /**
   * The roles of each user in scope, by role id, from one join of assignments, roles and grants.
   * The owner role holds every leaf. A stored leaf that the registry does not know is left out.
   */
  protected async grantRoles(userIds: readonly string[], tenantId: string | undefined): Promise<Map<string, Map<string, Role>>> {
    const rows = await this.db
      .selectDistinct({
        userId: userRoles.userId,
        id: roles.id,
        slug: roles.slug,
        label: roles.label,
        tenantId: roles.tenantId,
        permission: rolePermissions.permission,
      })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(and(inArray(userRoles.userId, [...userIds]), inScope(userRoles.tenantId, tenantId), inScope(roles.tenantId, tenantId)));
    const out = new Map<string, Map<string, Role>>();
    for (const r of rows) {
      const held = out.get(r.userId) ?? new Map<string, Role>();
      out.set(r.userId, held);
      const owner = r.id === OWNER_ROLE_ID;
      const role = held.get(r.id) ?? { id: r.id, slug: r.slug, label: r.label, tenantId: r.tenantId, permissions: owner ? this.registry.all() : [] };
      held.set(r.id, role);
      if (!owner && r.permission !== null && this.registry.has(r.permission)) role.permissions.push(r.permission);
    }
    for (const held of out.values()) for (const role of held.values()) role.permissions.sort();
    return out;
  }

  /** Stored leaves per role, in registry order, without leaves that the registry does not know. */
  protected async leavesOf(roleIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (roleIds.length === 0) return out;
    const rows = await this.db
      .select({ roleId: rolePermissions.roleId, permission: rolePermissions.permission })
      .from(rolePermissions)
      .where(inArray(rolePermissions.roleId, roleIds));
    for (const row of rows) {
      if (!this.registry.has(row.permission)) continue;
      out.set(row.roleId, [...(out.get(row.roleId) ?? []), row.permission]);
    }
    for (const list of out.values()) list.sort();
    return out;
  }

  /** Role rows with their leaves. The owner role holds every leaf of the registry. */
  protected async withLeaves(rows: RoleRow[]): Promise<Role[]> {
    const leaves = await this.leavesOf(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      label: r.label,
      tenantId: r.tenantId,
      permissions: r.id === OWNER_ROLE_ID ? this.registry.all() : (leaves.get(r.id) ?? []),
    }));
  }

  protected async findRole(roleId: string): Promise<RoleRow> {
    const [row] = await this.db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!row) throw denied('rbac.role.missing', `No role with id ${roleId}.`, { roleId });
    return row;
  }

  protected require(held: Set<string>, leaf: string, actor: Actor, tenantId: string | null): void {
    if (held.has(leaf)) return;
    throw denied('rbac.denied', `User ${actor.userId} does not hold "${leaf}" ${tenantId ? `in tenant ${tenantId}` : 'globally'}.`, {
      userId: actor.userId,
      permission: leaf,
      tenantId,
    });
  }

  /** The role, after the checks of `grant` and `revoke`: known leaves, `roles.write`, and every leaf held. */
  protected async editableRole(actor: Actor, roleId: string, perms: string[], action: 'grant' | 'revoke'): Promise<RoleRow> {
    assertKnown(this.registry, perms);
    if (roleId === OWNER_ROLE_ID) {
      throw denied('rbac.role.owner', 'The owner role holds every leaf. It has no grants to change.', { roleId });
    }
    const role = await this.findRole(roleId);
    const held = await this.held(actor, role.tenantId);
    this.require(held, 'roles.write', actor, role.tenantId);
    const missing = perms.filter((p) => !held.has(p));
    if (missing.length > 0) {
      throw denied(`rbac.${action}.not-held`, `User ${actor.userId} cannot ${action} leaves that they do not hold: ${missing.join(', ')}.`, {
        userId: actor.userId,
        roleId,
        missing,
      });
    }
    return role;
  }

  /**
   * The role and the tenant of the assignment, after the checks of `assign` and `unassign`:
   * a tenant role stays in its tenant, the actor holds `roles.assign` there, and every leaf of the role.
   */
  protected async assignable(
    actor: Actor,
    roleId: string,
    tenantId: string | undefined,
    action: 'assign' | 'unassign',
  ): Promise<{ role: RoleRow; tenant: string | null }> {
    const role = await this.findRole(roleId);
    if (role.tenantId && tenantId && role.tenantId !== tenantId) {
      throw denied('rbac.role.tenant', `Role "${role.slug}" belongs to tenant ${role.tenantId}, not to tenant ${tenantId}.`, {
        roleId,
        roleTenantId: role.tenantId,
        tenantId,
      });
    }
    const tenant = role.tenantId ?? tenantId ?? null;
    const held = await this.held(actor, tenant);
    this.require(held, 'roles.assign', actor, tenant);
    const leaves = role.id === OWNER_ROLE_ID ? this.registry.all() : ((await this.leavesOf([role.id])).get(role.id) ?? []);
    const missing = leaves.filter((p) => !held.has(p));
    if (missing.length > 0) {
      throw denied(`rbac.${action}.not-held`, `User ${actor.userId} cannot ${action} role "${role.slug}": they do not hold ${missing.join(', ')}.`, {
        userId: actor.userId,
        roleId,
        missing,
      });
    }
    return { role, tenant };
  }
}
