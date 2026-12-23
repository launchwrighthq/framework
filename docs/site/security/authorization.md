---
title: Authorization
sources:
  - modules/rbac/README.md
  - modules/rbac/ts/src/config.mts
  - modules/rbac/ts/src/permissions.mts
  - modules/rbac/ts/src/services/rbac.mts
  - modules/rbac/ts/src/services/registry.mts
  - modules/rbac/ts/src/services/middleware.mts
  - modules/rbac/ts/src/commands/rbac.command.mts
  - modules/rbac/py/src/launchwright/rbac/services/reader.py
  - modules/rbac/py/src/launchwright/rbac/services/writer.py
  - modules/api/README.md
  - modules/auth/ts/src/routes.mts
synced:
  commit: 616547c53
  hash: sha256:1ae65cf02d8e5df3d43c4b3220b865e98a745be8b3ae448f365f895cb4baf9b5
---

# Authorization

- [Introduction](#introduction)
- [Defining Permissions](#defining-permissions)
  - [Leaves](#leaves)
  - [Registering a Set](#registering-a-set)
  - [Permission Types](#permission-types)
- [Roles and Assignments](#roles-and-assignments)
  - [Creating a Role](#creating-a-role)
  - [Global and Tenant Scope](#global-and-tenant-scope)
  - [The Owner Role](#the-owner-role)
  - [No Escalation](#no-escalation)
  - [The System Actor](#the-system-actor)
- [Protecting Routes](#protecting-routes)
  - [Endpoint Permissions](#endpoint-permissions)
  - [The Route Group Middleware](#the-route-group-middleware)
  - [One Read per Request](#one-read-per-request)
  - [Checking in Code](#checking-in-code)
- [Reading Roles](#reading-roles)
- [Python Access](#python-access)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `rbac` module gives roles and permissions to a project. A permission is a leaf such as
`episodes.write`. Each module and the project add their own leaves to one open registry. A role
holds leaves. A user holds many roles. A role, or one assignment of a role, applies in one tenant
or in all tenants. A user can grant only the leaves that the user holds.

This page adds permissions to the `podcasts` project from [Installation](../getting-started/installation.md).
Listeners read episodes. Editors write them. Only a producer publishes them.
[Authentication](authentication.md) gives the actor that these checks read.

```bash
lw add rbac
```

`lw add` also adds `kernel` and `db`. The module has no env keys. The table names come from the
`db.tables.rbac` map.

## Defining Permissions {#defining-permissions}

### Leaves {#leaves}

A leaf is `area.verb`. An area can have dots, as in `telegram.bots.read`. A verb is one word of
lower case letters, digits, `_` and `-`, and it starts with a letter. `definePermissions(area, verbs)`
makes a `PermissionSet`. A malformed area or verb throws `BootError('rbac.permission.malformed')`.

```ts
// apps/api/src/permissions.mts
import { definePermissions } from '@launchwrighthq/rbac';

export default definePermissions('episodes', ['read', 'write', 'publish']);
```

### Registering a Set {#registering-a-set}

A provider registers its set in `register()`. The module that owns a leaf registers it. The same
leaf from two sets is not an error.

```ts
// apps/api/src/providers/app.provider.mts
import { provider } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import episodes from '../permissions.mts';

export default provider({
  name: 'app',
  requires: ['rbac'],
  register(app) {
    app.get(PERMISSIONS).register(episodes);
  },
});
```

A project with no `permissions.mts` lists the leaves in config instead. A malformed leaf stops the
boot with the key `rbac.permissions.<n>`:

```ts
rbac: { permissions: ['episodes.read', 'episodes.write', 'episodes.publish'] },
```

`grant`, `revoke` and `can` throw `rbac.permission.unknown` for a leaf that the registry does not
know. A stored leaf that the registry no longer knows is left out of every read.

### Permission Types {#permission-types}

`lw rbac types [out]` imports the permission sources, adds the `roles.*` leaves and writes
`export type Permission = 'episodes.read' | ...`. The default `out` is
`packages/contract/src/permissions.gen.mts`. The default sources are `src/permissions.mts` of each
`node` app of the `apps` section, `apps/api/src/permissions.mts` by default.

```bash
lw rbac types
lw rbac types --python --out apps/ai/src/podcasts_ai/permissions.py
```

`--python` writes the same leaves as a Python module: one `Final` constant per leaf and the
`Permission` literal type. `episodes.publish` gives `EPISODES_PUBLISH: Final = "episodes.publish"`.
Two leaves that give one constant name fail with `rbac.types.collision`. The FastAPI dependency
`require` of `launchwright.http.services.actor` takes these constants, as
[Guards](../basics/guards.md#python-behind-a-forward-route) shows.

## Roles and Assignments {#roles-and-assignments}

### Creating a Role {#creating-a-role}

`RbacService` (token `RBAC`) makes roles, grants leaves and assigns roles. A slug matches
`^[a-z][a-z0-9-]{1,31}$` and is unique in its scope (`rbac.role.exists`). A seed makes the
`podcasts` editor role:

```ts
import { RBAC } from '@launchwrighthq/rbac';

const rbac = app.get(RBAC);
const system = { userId: 'seed', tenantId, via: 'system' as const };
const editor = await rbac.createRole(system, { slug: 'editor', label: 'Editor', tenantId });
await rbac.grant(system, editor.id, ['episodes.read', 'episodes.write']);
await rbac.assign(system, userId, editor.id);
```

| Method | Needs |
|---|---|
| `createRole`, `updateRole`, `deleteRole` | `roles.write` in the tenant of the role. `deleteRole` also needs every leaf of the role (`rbac.delete.not-held`), and `force` for a role that a user still holds (`rbac.role.assigned`). |
| `grant`, `revoke` | `roles.write` in the tenant of the role. |
| `assign`, `unassign` | `roles.assign` in the tenant of the assignment. |
| `listRoles`, `getRole`, `roleMembers` | `roles.read` in that tenant. |

`updateRole(actor, roleId, { label })` changes the label of a role. The slug, the leaves and the
assignments stay. The owner role cannot change (`rbac.role.reserved`). Unique keys of the tables hold
one role per slug in a scope and one assignment per user, role and tenant, also when two calls run at
once.

A missing `roles.*` leaf throws `rbac.denied`. Each check reads the database and has no cache, so a
revoke applies at the next request.

### Global and Tenant Scope {#global-and-tenant-scope}

A role with no `tenantId` is global. A tenant role can only be assigned in its tenant
(`rbac.role.tenant`). An assignment with no tenant applies in every tenant. An assignment with a
tenant applies only there. `permissionsOf(userId, tenantId)` and `rolesOf(userId, tenantId)` give
the global assignments plus the assignments in `tenantId`. Without `tenantId`, they give the global
assignments only. `grantsOf(userId, tenantId)` gives both, the roles and the union of their
leaves, from one join query. `permissionsOfMany(userIds, tenantId)` gives a map of the leaves of
each user, with the same rule, in one read for any number of users. A user without a role gets an
empty set. A custom `RbacService` must implement them. `can(actor, p, tenantId?)` checks in `tenantId`, else in
`actor.tenantId`.
[Tenancy](tenancy.md) explains the tenant of a request.

### The Owner Role {#the-owner-role}

The role `owner` (`OWNER_ROLE_ID`, slug `OWNER_SLUG`) holds every leaf of the registry, also a
leaf that a later module adds. It has no grant rows. `assign` creates its row on first use. Its
slug is reserved, and `deleteRole` refuses it with `rbac.role.reserved`.

### No Escalation {#no-escalation}

An actor can grant only a leaf that the actor holds. `grant` and `revoke` throw
`rbac.grant.not-held` and `rbac.revoke.not-held`. `assign` needs every leaf of the role
(`rbac.assign.not-held`), so only an owner can make an owner. `assignCheck(actor, roleId, tenantId?)`
reads only. It gives `{ role, missing }`, the leaves of the role that the actor does not hold. The
invite flow of [Authentication](authentication.md#passwords-and-invites) uses it.

### The System Actor {#the-system-actor}

An actor with `via: 'system'` holds every leaf. Use it for seeds and jobs. Never build an actor
from request input.

## Protecting Routes {#protecting-routes}

### Endpoint Permissions {#endpoint-permissions}

An `endpoint` of the `api` module declares its permission once. The call runs the check before the
handler. No actor gives 401 `api.auth.required`. A leaf that the user does not hold in the tenant of
the actor gives 403 `api.permission.denied`. `audit: true` writes an [audit row](audit-log.md).

```ts
import { endpoint, z } from '@launchwrighthq/api';

export const publishEpisode = endpoint({
  summary: 'Publish an episode',
  input: z.object({ id: z.string().uuid() }),
  output: z.object({ id: z.string().uuid() }),
  permission: 'episodes.publish',
  audit: true,
  async handle({ input, ctx }) {
    return ctx.get(EPISODES).publish(input.id, ctx.actor);
  },
});
```

`permission: null` makes an endpoint public.

### The Route Group Middleware {#the-route-group-middleware}

A plain `http` route group takes `permission` as well. The `permissionGuard` of `auth` runs
`requirePermission` for it. A route can also name the middleware itself. `requirePermission(p)`
answers `401 { "error": "unauthenticated" }` with no actor, and
`403 { "error": "forbidden", "permission": p }` when the actor lacks the leaf. A malformed leaf throws
when the route is defined.

```ts
import { requirePermission } from '@launchwrighthq/rbac';

const gate = requirePermission('episodes.write');
```

### One Read per Request {#one-read-per-request}

A request reads the roles and leaves of its actor once. `requestGrants(ctx, actor)` runs
`grantsOf` at the first call and keeps the result in `ctx.vars` for the rest of the request. The
route guard, the second-factor check of `auth` (`auth.totp.requiredFor`) and `endpoint.run` of
`api` read it there, so a request with all three makes one roles query.
`canInRequest(ctx, actor, p)` checks one leaf through the same cache. The cache lives only as
long as the request: a revoke shows from the next request on, on every replica.

### Checking in Code {#checking-in-code}

A service checks a leaf with `can`:

```ts
if (!(await app.get(RBAC).can(actor, 'episodes.publish'))) {
  throw new HttpError(403, 'episodes.forbidden', 'You cannot publish episodes');
}
```

## Reading Roles {#reading-roles}

`listRoles(actor, tenantId?)` gives the global roles and the roles of the tenant, sorted by slug,
with their leaves. `getRole(actor, roleId)` gives one role or `undefined`. `roleMembers(actor,
roleId, tenantId?)` gives `{ userId, roleId, tenantId }` rows. A console page or an admin page uses
these methods and never reads the tables. The `rbac` tables are not filtered by the tenant scope,
because a read needs the global rows and the rows of one tenant together. Each query names the
tenant itself.

## Python Access {#python-access}

`launchwright-rbac` reads the same tables with the same rules. Python has no registry, and its
only write is the role assignment of an operator tool.

```python
from launchwright.db import DbProvider
from launchwright.kernel import make_container
from launchwright.rbac import RbacProvider, RbacReader

container = make_container([DbProvider(), RbacProvider()], {"db": {"url": url}})
async with container() as request:
    reader = await request.get(RbacReader)
    allowed = await reader.can(user_id, "episodes.read", tenant_id)
```

For an owner, `Permissions.owner` is true and `in` is true for every leaf.

Sync code reads with `SyncRbacReader(session, tables=None)` on a `Session` or a `Connection`. It
reads in the open transaction of the caller, so it sees rows that are not committed yet, such as
the rows of a savepoint test. It has the same methods, rules and errors as `RbacReader`, and both
readers run the selects of `build_role_ids` and `build_permissions`:

```python
from launchwright.rbac import SyncRbacReader

allowed = SyncRbacReader(session, tables).can(user_id, "episodes.read", tenant_id)
```

An operator tool, such as a seed or an admin command, assigns a role with
`assign_role_sync(session, user_id, role_id, *, tenant_id=None, tables=None)`. It writes in the
open transaction of the caller and never commits. For `OWNER_ROLE_ID` it first creates the owner
row, as `assign` does in TS. It gives True for a new assignment and False when one exists. A
tenant role gets its own tenant. An unknown role raises `rbac.role.unknown`, and a tenant role in
another tenant raises `rbac.role.tenant`. The no-escalation check does not apply, because the
caller holds database credentials and no session:

```python
from launchwright.rbac import OWNER_ROLE_ID, assign_role_sync

with Session(engine) as session, session.begin():
    created = assign_role_sync(session, user_id, OWNER_ROLE_ID, tenant_id=tenant_id)
```

A Python app behind a forward route checks leaves with `require` in an async app and with
`ForwardGuard.require` in a sync app, as [Guards](../basics/guards.md#python-behind-a-forward-route)
shows. An API key behind a forward route reaches Python with its scope leaves under a `v2`
signature. The api-key guard sets `scopeLeaves` on the actor: each scope of the key through
`api.scopes.aliases`. The check refuses a leaf outside the scopes with 403 `http.scope.missing`, then checks
RBAC on the key's user, as the `api` module does with `authorize: 'rbac'`.

## Testing {#testing}

`RbacStore` runs on the PGlite database of `createTestDb`, with no app and no provider. This test
checks that an editor writes episodes but does not publish them:

```ts
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import {
  type Actor,
  createPermissionRegistry,
  definePermissions,
  rbacPermissions,
  RbacStore,
  rolePermissions,
  roles,
  userRoles,
} from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const SYSTEM: Actor = { userId: 'system', tenantId: TENANT, via: 'system' };
const ada: Actor = { userId: 'ada', tenantId: TENANT, via: 'session' };

let db: Db;
let rbac: RbacStore;

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles]);
  const episodes = definePermissions('episodes', ['read', 'write', 'publish']);
  rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, episodes]));
});

afterEach(async () => {
  await db.close();
});

describe('the editor role', () => {
  it('writes episodes and cannot publish them', async () => {
    const editor = await rbac.createRole(SYSTEM, { slug: 'editor', label: 'Editor', tenantId: TENANT });
    await rbac.grant(SYSTEM, editor.id, ['episodes.read', 'episodes.write']);
    await rbac.assign(SYSTEM, 'ada', editor.id, TENANT);
    expect(await rbac.can(ada, 'episodes.write')).toBe(true);
    expect(await rbac.can(ada, 'episodes.publish')).toBe(false);
  });
});
```

Each method of `RbacStore` that writes (`grant`, `revoke`, `assign`, `unassign`, `createRole`,
`updateRole`, `deleteRole` and `ensureOwnerRole`) emits an event in the transaction of the change, and only when
a row changed: `roleCreated`, `roleUpdated`, `roleDeleted`, `roleAssigned`, `roleUnassigned`, `permissionsGranted`
and `permissionsRevoked`. The outbox row commits or rolls back with the change, and an in-process
handler runs after the commit. `contracts/events/rbac.json` lists the payloads. Each method takes an
optional `{ tx }`. With it, the method and its
permission reads run in the transaction of the caller. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module rbac](../reference/modules/rbac.md): the config key, tables and leaves.
- [CLI commands](../reference/cli.md): `lw rbac types`.
- [Authentication](authentication.md): the session actor, and `totp.requiredFor` for roles.
- [Tenancy](tenancy.md): tenant scope of roles and assignments.
- [Audit Log](audit-log.md): the rows of `updateRole` and `deleteRole`, and of `audit: true` endpoints.
