# rbac

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/rbac` gives roles and permissions to a Launchwright project. Permissions live in
an open registry: each module and the project add their own leaves. A user holds many roles. A
role or an assignment can apply in one tenant or in all tenants. A user can grant only the leaves
that they hold. The Python side (`launchwright-rbac`) reads the same tables. Spec decisions D11
and D12 and sections 2.10, 2.11.4 and 2.26.6 describe it.

## What it gives

| Part | Exports |
|---|---|
| Registry | `definePermissions`, `PermissionSet`, `PermissionRegistry`, `createPermissionRegistry`, `isPermissionSet`, `assertKnown`, `LEAF`, token `PERMISSIONS` |
| Service | `RbacService`, `RbacStore`, `Actor` (the kernel type), `Role`, `NewRole`, `RoleMember`, `RbacAuditSink`, `OWNER_ROLE_ID`, `OWNER_SLUG`, token `RBAC` |
| Gate | `requirePermission(p)`, `Middleware`, `PermissionContext` |
| Request | `requestGrants` and `canInRequest` read the grants of the actor once per request. `requestTenant(ctx)` gives the tenant that the host of the request bound, or undefined. |
| Events | `roleCreated`, `roleUpdated`, `roleDeleted`, `roleAssigned`, `roleUnassigned`, `permissionsGranted`, `permissionsRevoked` (`contracts/events/rbac.json`). `RbacStore` emits each one in the transaction of the change, and only when a row changed. The outbox row commits with the change, and an in-process handler runs after the commit. |
| Account merge | `foldRoleGrants(tx, from, into)`: the role grants of both users as a union. The `rbac` fold hook of `auth` calls it (v0.2 spec 2.3). |
| Tables | `roles`, `rolePermissions`, `userRoles` (also from `@launchwrighthq/rbac/schema`) |
| Types | `renderPermissionTypes`, `writePermissionTypes`, `collectPermissions` |
| Provider | `rbacProvider`, config schema `rbacConfig` |
| Command | `lw rbac types [out]` and `lw rbac types --python --out <file>` (`commands/rbac.command.mts`) |
| Leaves | `rbacPermissions`: `roles.read`, `roles.write`, `roles.assign` |

## Config keys

Section `rbac`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `permissions` | string array | `[]` | More leaves for the registry. A malformed leaf fails boot with key `rbac.permissions.<n>`. |

The provider requires `db`. Without the `db` provider, `createApp` fails with
`kernel.provider.missing`. The table names come from the `db.tables.rbac` map.

## Drivers

The module has no driver kind.

## Permission leaves

- A leaf is `area.verb`, for example `notes.read`. An area can have dots
  (`support.tickets.read`). A verb is one word of `[a-z][a-z0-9_-]*`.
- `definePermissions(area, verbs)` makes a `PermissionSet`. A malformed area or verb throws
  `BootError('rbac.permission.malformed')`.
- A module that requires `rbac` adds its set in its own `register()`:
  `app.get(PERMISSIONS).register(set)`. The same leaf from two sets is not an error.
- `grant`, `revoke` and `can` throw `rbac.permission.unknown` for a leaf that the registry does
  not know. A stored leaf that the registry no longer knows is left out of every read.

## Rules

- `rbac_roles.tenant_id` NULL is a global role. A tenant role can only be assigned in its tenant
  (`rbac.role.tenant`).
- `rbac_user_roles.tenant_id` NULL is an assignment for every tenant. An assignment with a tenant
  applies only in that tenant.
- `permissionsOf(userId, tenantId)` and `rolesOf(userId, tenantId)` give the global assignments
  plus the assignments in `tenantId`. Without `tenantId` they give the global assignments only.
- `can(actor, p, tenantId?)` checks in `tenantId`, else in `actor.tenantId`.
- The `owner` role (`OWNER_ROLE_ID`) holds every leaf of the registry, also leaves added later. It
  has no grant rows. `assign` creates its row on first use. Its slug is reserved.
- `grant` and `revoke` need `roles.write` in the tenant of the role, and the actor must hold every
  leaf in the list (`rbac.grant.not-held`, `rbac.revoke.not-held`).
- `assign` and `unassign` need `roles.assign` in the tenant of the assignment, and the actor must
  hold every leaf of the role (`rbac.assign.not-held`). So only an owner can make an owner.
- `assignCheck(actor, roleId, tenantId?)` reads only. It gives `{ role, missing }`: the leaves of
  the role that the actor does not hold in the tenant. It does not ask for `roles.assign`, and gives
  undefined for an unknown role or a role of another tenant. The `auth` invite uses it.
- `createRole` needs `roles.write` in the tenant of the new role. A slug is
  `^[a-z][a-z0-9-]{1,31}$` and is unique in its scope (`rbac.role.exists`): one role per slug in a
  tenant, and one per slug among the global roles. A unique key of the table holds the rule, so two
  calls at once make one role. A second key holds one assignment per user, role and tenant, so
  `assign` twice at once adds one row and emits one event.
- `updateRole(actor, roleId, { label })` changes the label and gives the role back. It needs
  `roles.write` in the tenant of the role and refuses the owner role (`rbac.role.reserved`). The slug,
  the leaves and the assignments stay. When `audit` is installed, it writes the audit row
  `roles.update` in the same transaction. The same label writes nothing.
- `listRoles(actor, tenantId?)` gives the global roles and the roles of the tenant (default: the
  actor's tenant), sorted by slug, with their leaves. `getRole(actor, roleId)` gives one role or
  undefined. `roleMembers(actor, roleId, tenantId?)` gives the global assignments and the
  assignments in the tenant (`{ userId, roleId, tenantId }`, sorted by user id). Each read needs
  `roles.read` in that tenant. A console or an admin page uses these and never reads the tables.
- `deleteRole(actor, roleId, { force? })` refuses the owner role (`rbac.role.reserved`). It needs
  `roles.write` in the tenant of the role and every leaf of the role (`rbac.delete.not-held`). A
  role that a user still holds needs `force` (`rbac.role.assigned`); then its assignments and
  grants go with it. When `audit` is installed, the audit row `roles.delete` (with the slug, the
  leaves and the member count before) is written in the same transaction.
- A missing `roles.*` leaf throws `rbac.denied`.
- An actor with `via: 'system'` holds every leaf. Use it for seeds and jobs. Never build an
  actor from request input.
- Each check reads the database. There is no cache, so a revoke applies at the next request.

The rbac tables are not filtered by `TenantScope`, because a read needs the global rows and the
rows of one tenant together. Each query of `RbacStore` names the tenant in its condition.

## `requirePermission`

`requirePermission(p)` gives a route group middleware `(ctx, next) => Promise<Response>`. The
context needs `actor` and `container` (a scope that resolves `RBAC`). It does not import `http`.

- No actor: `401 { "error": "unauthenticated" }`.
- Leaf not held in `actor.tenantId`: `403 { "error": "forbidden", "permission": p }`.
- A malformed leaf throws when the route is defined.

## `lw rbac types`

`lw rbac types [out]` imports the permission sources, registers each exported `PermissionSet`
with the `roles.*` leaves, and writes `export type Permission = 'a.read' | ...` to `out`. The
default `out` is `packages/contract/src/permissions.gen.mts`. The default sources are
`<path>/src/permissions.mts` of each `node` app of config section `apps` that has one.
A project with no section `apps` reads `apps/api/src/permissions.mts`.
The command option `sources` replaces them.

`lw rbac types --python --out <file>` writes the same leaves to a Python module: one `Final`
constant per leaf and the `Permission` literal type. A leaf `support.tickets.re_open` gives
`SUPPORT_TICKETS_RE_OPEN: Final = "support.tickets.re_open"`. Two leaves that give one constant
name, such as `a-b.read` and `a_b.read`, fail with `rbac.types.collision`. `--python` needs
`--out`. `--out <file>` also names the TS file. The FastAPI dependency `require` of
`launchwright.http.services.actor` takes these constants.

## Python

```py
from launchwright.db import DbProvider
from launchwright.kernel import make_container
from launchwright.rbac import RbacProvider, RbacReader

container = make_container([DbProvider(), RbacProvider()], {"db": {"url": url}})
async with container() as request:
    reader = await request.get(RbacReader)
    held = await reader.permissions_of(user_id, tenant_id)    # Permissions(leaves, owner)
    allowed = await reader.can(user_id, "notes.read", tenant_id)
```

- The rules are the same as in TS. Python only reads.
- Python has no registry. For an owner, `Permissions.owner` is True and `in` is True for every
  leaf. `can` refuses a string that is not `area.verb` with `rbac.permission.malformed`.
- `RbacTables.named(map)` uses the `db.tables.rbac` map. `RbacTables.from_snapshot(load_tables(...))`
  uses the snapshot tables.

`SyncRbacReader(session, tables=None)` reads through a sync `Session` or `Connection`, in its open
transaction, so it sees rows that the caller has not committed. It has `role_ids_of`,
`permissions_of` and `can`, with the rules and errors of `RbacReader`, and it never writes.
`build_role_ids(tables, user_id, tenant_id)` and `build_permissions(tables, role_ids)` give the two
selects that both readers run, so one SQL text serves both. `check_leaf(permission)` raises
`rbac.permission.malformed` for a string that is not `area.verb`.

```py
from launchwright.rbac import SyncRbacReader

with Session(engine) as session:
    allowed = SyncRbacReader(session, tables).can(user_id, "notes.read", tenant_id)
```

`ForwardGuard` of `launchwright.http.services.guard` uses it for a sync FastAPI app (see the `http`
README).

`assign_role_sync(session, user_id, role_id, *, tenant_id=None, tables=None) -> bool` assigns a
role in the open transaction of the caller and never commits. It is for an operator tool, such as
a seed or a copy of users. For `OWNER_ROLE_ID` it first inserts the owner row (slug `owner`, label
`Owner`) unless it exists, as `RbacService.ensureOwnerRole` does. It inserts the assignment unless
one exists, and gives True for a new row. A tenant role gets its own tenant. An unknown role
raises `rbac.role.unknown`, and a tenant role assigned in another tenant raises
`rbac.role.tenant`. The TS check that the actor holds the leaves of the role does not apply: the
caller holds database credentials, not a session.

```py
from launchwright.rbac import OWNER_ROLE_ID, assign_role_sync

with Session(engine) as session, session.begin():
    assign_role_sync(session, user_id, OWNER_ROLE_ID, tenant_id=tenant_id)
```

## Example

```ts
// apps/api/src/permissions.mts
import { definePermissions } from '@launchwrighthq/rbac';
export default definePermissions('notes', ['read', 'write', 'publish']);

// apps/api/src/providers/app.provider.mts
import { PERMISSIONS, RBAC, requirePermission } from '@launchwrighthq/rbac';
import notes from '../permissions.mts';

export default provider({
  name: 'app',
  requires: ['rbac'],
  register(app) {
    app.get(PERMISSIONS).register(notes);
  },
});

// A seed, as the system actor:
const rbac = app.get(RBAC);
const system = { userId: 'seed', tenantId, via: 'system' as const };
const editor = await rbac.createRole(system, { slug: 'editor', label: 'Editor', tenantId });
await rbac.grant(system, editor.id, ['notes.read', 'notes.write']);
await rbac.assign(system, userId, editor.id);

// A route group gate:
const gate = requirePermission('notes.write');
```

## User data

`rbac_user_roles` holds a user id, a role id and a tenant id, and no personal column. Erasure
keeps the rows: the erased user cannot sign in.

## Tests

- `ts/tests/unit/` runs on PGlite.
- `py/tests/integration/test_cross_language.py` runs `ts/tests/support/cross-writer.mts` with
  Node. TS writes roles and assignments to the Postgres of `lw test` through `RbacStore`, and
  Python reads the same leaves through `RbacReader`.

## Links

- Reference: [rbac](../../docs/site/reference/modules/rbac.md).
- Guide: [Authorization](../../docs/site/security/authorization.md).
