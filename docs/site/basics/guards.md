---
title: Guards
sources:
  - modules/http/README.md
  - modules/http/ts/src/services/app.mts
  - modules/http/ts/src/services/middleware.mts
  - modules/http/ts/src/services/routes.mts
  - modules/http/ts/src/tokens.mts
  - modules/http/py/src/launchwright/http/services/actor.py
  - modules/http/py/src/launchwright/http/services/guard.py
  - modules/auth/README.md
  - modules/auth/ts/src/provider.mts
  - modules/auth/ts/src/services/guard.mts
  - modules/api/ts/src/services/keys.mts
  - modules/rbac/README.md
  - modules/rbac/ts/src/services/registry.mts
  - modules/api/README.md
  - playground/apps/api/src/permissions.mts
  - playground/apps/api/src/providers/app.provider.mts
synced:
  commit: 989a78477
  hash: sha256:b335a1578e8bc1b5e0332a79c3ea3f1e275d863850d3d4adeda89286a4884809
---

# Guards

- [Introduction](#introduction)
- [Protecting Routes](#protecting-routes)
  - [Auth Methods](#auth-methods)
  - [Permissions](#permissions)
- [Declaring Permission Leaves](#declaring-permission-leaves)
- [The Guards of the Modules](#guards-of-the-modules)
  - [Mixed Auth Methods](#mixed-auth-methods)
- [Middleware](#middleware)
  - [Middleware Order](#middleware-order)
  - [Global Middleware](#global-middleware)
- [Writing a Guard](#writing-a-guard)
- [Python Behind a Forward Route](#python-behind-a-forward-route)
- [Refusals](#refusals)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A guard decides who may call a route. A route names the check in its options: `auth` for who the
caller is, and `permission` for what the caller may do. The `http` module does not know how to
check either one. A module binds a guard in `HTTP_GUARDS`, and `buildHonoApp` asks each guard
about each route when it builds the app. Middleware is the second tool: your own code that runs
around a handler. This page protects the `podcasts` episodes: a session or an API key for the
caller, and the leaf `episodes.write` for an upload.

## Protecting Routes {#protecting-routes}

Put `auth` and `permission` on a group or on one route. A route inherits the options of its group
and can override them. [Routing](routing.md#route-groups) lists all group options.

### Auth Methods {#auth-methods}

`auth` names one auth method or a list of methods. The `auth` module serves `session`, and the
`api` module serves `api-key`. The `podcasts` API accepts both on the version `v1`:

```ts
r.api({ version: 'v1', auth: ['session', 'api-key'] }, (a) => {
  a.get('/episodes', episodes.listEpisodes, { id: 'episodes.list' });
});
```

### Permissions {#permissions}

`permission` names one permission leaf. The guard checks it for the actor in the tenant of the
request. The upload route of the `podcasts` API needs `episodes.write` on top of a session:

```ts
r.group({ name: 'studio', locales: 'none', auth: 'session' }, (g) => {
  g.post('/uploads', receiveUpload, { permission: 'episodes.write' });
});
```

An API endpoint declares its own `permission` in `endpoint()`. The `api` module checks it with the
same leaves. See [Validation](validation.md) for the endpoint object and
[Authorization](../security/authorization.md) for roles and grants.

## Declaring Permission Leaves {#declaring-permission-leaves}

A leaf is `<area>.<verb>`, for example `episodes.publish`. `definePermissions(area, verbs)` makes
the set of an area. Declare the set in the `permissions.mts` of the area's domain module, and
export it from the entry file of the module:

```ts
// apps/api/src/modules/episodes/permissions.mts
import { definePermissions } from '@launchwrighthq/rbac';

export const episodesPermissions = definePermissions('episodes', ['read', 'write', 'publish']);
```

The app's `src/permissions.mts` takes the set of each module from its entry file. The app
provider registers it, so the leaves exist when a role grants them:

```ts
// apps/api/src/permissions.mts
import { episodesPermissions } from './modules/episodes/index.mts';

export default episodesPermissions;
```

```ts
// apps/api/src/providers/app.provider.mts
import { provider } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import episodes from '../permissions.mts';

export default provider({
  name: 'app',
  requires: ['kernel', 'http', 'rbac'],
  register(app) {
    app.get(PERMISSIONS).register(episodes);
  },
});
```

An area or a verb outside lower case words throws `BootError` with the code
`rbac.permission.malformed`. A grant of a leaf that no set declares throws `rbac.permission.unknown`.

`lw rbac types` reads `src/permissions.mts` of each `node` app and writes the leaves of every set
that the file exports as TS types.
`lw rbac types --python --out <file>` writes them as Python constants: `episodes.publish` gives
`EPISODES_PUBLISH: Final = "episodes.publish"`.

## The Guards of the Modules {#guards-of-the-modules}

| Method | Module | What the guard does |
|---|---|---|
| `session` | `auth` | Sets `ctx.actor` from the live session. A route with only `session` and no live session answers 401 `auth.unauthenticated`. With `auth.accounts.header` set, a cookie request with that header acts as the signed-in account that it names. |
| `permission` | `auth` and `rbac` | Calls `requirePermission` of `rbac` for the actor and the leaf. It reads the roles and leaves of the actor once per request (`RBAC.grantsOf`) and keeps them in `ctx.vars`. A gate that you mount by hand passes `vars: ctx.vars` to do the same. |
| `api-key` | `api` | Reads `Authorization: Bearer lw_...` and sets the actor with `via: 'api-key'`. A bad key answers 401 `api.key.invalid`. A route with only `api-key` and no key answers 401 `api.key.missing`. On the host of another tenant, the key answers 403 `api.key.tenant`. |

The `authProvider` adds `sessionGuard` and `permissionGuard` after the guards of earlier
providers. The `api` provider adds `apiKeyGuard`.

A request has one tenant. The host sets it first, and the credential must belong to that tenant. A
session of another tenant does not count, and a key of another tenant answers 403. On a host with no
tenant, the session or the key sets its own. With `db.defaultTenant: true`, the tenant of
each host is the default one. [Tenancy](../security/tenancy.md#the-tenant-middleware) explains the
host.

### Mixed Auth Methods {#mixed-auth-methods}

With a list such as `['session', 'api-key']`, a guard that finds no credential does not refuse the
request. It passes it on to the guard of the next method. After every guard has run, a route that
sets `auth` must have an actor. If none has set one, the request answers 401 `auth.required`. So a
request with no credential never reaches the handler.

## Middleware {#middleware}

A middleware gets the request context and `next`. It returns the response of `next()`, a changed
copy of it, or its own response. `middleware(fn)` declares one and checks its type. The `podcasts`
API keeps the middleware in `apps/api/src/middleware/`. This one refuses a preview episode for a
caller who is not marked as a beta listener:

```ts
// apps/api/src/middleware/beta-only.mts
import { HttpError, middleware } from '@launchwrighthq/http';

export const betaOnly = middleware(async (ctx, next) => {
  if (ctx.actor?.['beta'] !== true) {
    throw new HttpError(403, 'episodes.beta_only', 'This episode is for beta listeners.');
  }
  return next();
});
```

Add it to a group or a route in `middleware`:

```ts
r.group({ name: 'previews', locales: 'none', auth: 'session' }, (g) => {
  g.get('/previews/:id', getPreviewEpisode, { middleware: [betaOnly] });
});
```

A response can be immutable. A middleware that changes headers copies the response first:

```ts
const res = await next();
const copy = new Response(res.body, res);
copy.headers.set('x-robots-tag', 'noindex');
return copy;
```

A middleware that calls `next()` twice throws `http.middleware.next`.

### Middleware Order {#middleware-order}

Before the middleware of a route, every request runs `clientIp`, then `cors` when configured, then
the global middleware. A config rule grants a refusal that the route chain throws. A group rule, and
a config rule for a refusal of the global middleware, grant a thrown refusal only with
`grantErrors: true`. The middleware of one route runs in this order:

1. `cors` of the group, when the group sets it.
2. `admission`, then `timeout`.
3. `rateLimit`, unless the policy keys by the actor.
4. `bodyLimit`.
5. `csrf`.
6. The guards, then the check that an actor exists when the route sets `auth`.
7. `rateLimit` of a policy keyed by `user`, `tenant` or `api-key`.
8. The group middleware, outer group first, then the route middleware.
9. The `cache` header.

A guard runs before your middleware, so `ctx.actor` is set when your middleware runs.
`bodyLimitAfterMiddleware: true` on a group or a route moves `bodyLimit` after step 8.

### Global Middleware {#global-middleware}

`HTTP_MIDDLEWARE` is a list of middleware for every request. It runs after `clientIp` and `cors`
and also for a request that matches no route. The `api` module uses it for the version gate.

## Writing a Guard {#writing-a-guard}

A guard is a function `(route) => GuardResult | undefined`. It returns `undefined` for a route it
does not handle. Else it returns the middleware to run and `enforces`, a list with `auth`,
`permission` or both. A route with `auth` needs a guard that enforces `auth`. A route with
`permission` needs a guard that enforces `permission`. One gate never stands in for the other.

This provider adds a guard for the method `staff`, a header token for the internal tools of the
`podcasts` team. The guard compares the token with `safeEqual`:

```ts
// apps/api/src/providers/staff.provider.mts
import { HTTP_GUARDS, HttpError, type HttpGuard, middleware } from '@launchwrighthq/http';
import { CONFIG, provider, safeEqual } from '@launchwrighthq/kernel';

export default provider({
  name: 'staff',
  requires: ['kernel', 'http'],
  register(app) {
    const staffToken = (): string => app.get(CONFIG).section<{ staffToken: string }>('podcasts').staffToken;
    const guard: HttpGuard = (route) => {
      if (!route.auth?.includes('staff')) return undefined;
      return {
        enforces: ['auth'],
        middleware: middleware(async (ctx, next) => {
          const sent = ctx.req.headers.get('x-staff-token') ?? '';
          if (!safeEqual(sent, staffToken())) throw new HttpError(401, 'staff.invalid', 'The staff token is wrong.');
          ctx.actor = { id: 'staff', via: 'staff' };
          return next();
        }),
      };
    };
    const prior = app.has(HTTP_GUARDS) ? app.get(HTTP_GUARDS) : [];
    app.instance(HTTP_GUARDS, [...prior, guard]);
  },
});
```

A guard whose credential belongs to a tenant calls `bindRequestTenant(ctx.container, tenantId)` of
`@launchwrighthq/db`. The queries of the handler then run in that tenant. A request that already has
another tenant throws `db.tenant.rebound`, so compare the two first and answer 403.

The value of `staffToken` comes from a top-level section of `launchwright.config.ts`. The config
file reads the process environment, because a provider never does:

```ts
podcasts: { staffToken: process.env['STAFF_TOKEN'] ?? '' },
```

> [!WARNING]
> Compare a token with `safeEqual`, never with `===`. Never log the token or put it in an error
> message.

## Python Behind a Forward Route {#python-behind-a-forward-route}

A [forward route](routing.md#forward-routes) checks the session or the API key at Node and signs the actor in the
headers `x-lw-actor` and `x-lw-actor-sig`. A Python app reads them with the FastAPI dependencies
`current_actor` and `require` of `launchwright.http.services.actor`. They need the extra
`launchwright-http[rbac]` and an app from `create_app`. `ForwardActor` and `install_errors` come
from `launchwright.http`:

```python
from typing import Annotated

from fastapi import Depends
from launchwright.http import ForwardActor, create_app, install_errors
from launchwright.http.services.actor import require

from studio.permissions import EPISODES_PUBLISH

app = install_errors(create_app(container))


@app.post("/api/studio/episodes/{episode_id}/publish")
async def publish(episode_id: str, actor: Annotated[ForwardActor, Depends(require(EPISODES_PUBLISH))]) -> dict[str, str]:
    return {"episode": episode_id, "by": actor.user_id}
```

`current_actor` gives the `ForwardActor` with `user_id`, `session_id`, `tenant_id`, `via` and
`scopes`. `session_id` is `None` for an actor without a session, and `tenant_id` is `None` for an
actor without a tenant. `scopes` holds the leaves of an API key, and is `None` for a session. It
compares the signature with `safe_equal` and refuses a timestamp more than 30 seconds from the
container clock. `require(permission)` answers 403 `http.scope.missing` for an API key whose scopes
do not hold the leaf. Then it gives the actor when the RBAC reader grants the leaf, and answers
403 `rbac.forbidden` when it does not. `install_errors(app)` answers an `HttpError` with its status
and code, and any other exception with 500 `http.internal`. The Python settings take the same
`http.forward.key` as the Node app. The key is optional: a process that never verifies an actor
loads without it, and each verify then raises `http.forward.key`.

A sync FastAPI app has no request scope of the container. `ForwardGuard` of
`launchwright.http` gives it the same checks as sync dependencies. `launchwright.http` loads it on
its first read, so the package imports without the `rbac` extra. `require` reads
the leaves through the `Session` of the route, so a savepoint test sees the rows of its open
transaction:

```python
from launchwright.http import ForwardGuard

guard = ForwardGuard.from_settings(http_settings, clock)


@app.post("/api/studio/episodes/{episode_id}/publish")
def publish(episode_id: str, actor: Annotated[ForwardActor, Depends(guard.require(EPISODES_PUBLISH, get_db))]) -> dict[str, str]:
    return {"episode": episode_id, "by": actor.user_id}
```

`get_db` is the dependency of the app that gives the request's `Session`. `guard.actor` is the sync
twin of `current_actor`. `ForwardGuard.from_settings` raises `http.forward.key` when the key is not
set, so a sync app fails when it starts.

## Refusals {#refusals}

| Status | Code | Cause |
|---|---|---|
| 401 | `auth.unauthenticated` | A route with only `session` and no live session. |
| 401 | `auth.required` | A route with `auth` and no actor after every guard. |
| 401 | `api.key.missing`, `api.key.invalid` | A route with only `api-key`, and a key that is missing or bad. |
| 403 | `auth.totp.required` | The role of the session user needs the second factor and the user has not turned it on. The session guard answers it on every route except the enrollment routes. |
| 403 | `api.key.tenant` | An API key, an OAuth token or a partner key is sent to the host of another tenant. The message names no tenant. `/mcp` and the partner API answer it too. |
| 403 | `api.key.suspended` | The user of the key is blocked or deleted. |
| 403 | `api.key.not-held` | A key is created for a scope whose leaf the creator does not hold. A key that manages keys gets it too, for a scope that the caller key lacks. |
| 403 | `api.permission.denied`, `api.scope.missing` | The endpoint permission is not held, or the key has no such scope. |
| 401 | `http.actor.missing`, `http.actor.signature`, `http.actor.invalid`, `http.actor.expired` | Python behind a forward route: the actor headers are missing, forged, malformed or older than 30 seconds. |
| 403 | `http.scope.missing` | Python behind a forward route: the API key has no scope for the leaf. |
| 403 | `rbac.forbidden` | Python behind a forward route: `require` finds no grant of the leaf. |

A build error is different from a refusal. A route with `auth` or `permission` and no guard for it
throws `LaunchwrightError` with the code `http.guard.missing` when `buildHonoApp` runs. The app
never starts with an open route that you meant to protect.

## Testing {#testing}

A test binds a small guard in `HTTP_GUARDS` before `buildHonoApp`, so it needs no database. This
guard sets an actor from a header and passes a request with no header on:

```ts
import { buildHonoApp, HTTP_GUARDS, httpProvider, middleware, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

describe('GET /studio', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('refuses a request with no actor', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    const guard = middleware(async (ctx, next) => {
      const user = ctx.req.headers.get('x-user');
      if (user !== null) ctx.actor = { id: user };
      return next();
    });
    app.instance(HTTP_GUARDS, [() => ({ middleware: guard, enforces: ['auth'] })]);
    const table = routes((r) => r.get('/studio', () => 'ok', { auth: 'session' }));
    const hono = buildHonoApp(app, [table]);

    const refused = await hono.request('/studio');
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: { code: 'auth.required', message: 'Authentication is required.' } });
    expect((await hono.request('/studio', { headers: { 'x-user': 'u1' } })).status).toBe(200);
  });

  it('fails the build for a route with no guard', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    const table = routes((r) => r.get('/studio', () => 'ok', { permission: 'episodes.write' }));
    expect(() => buildHonoApp(app, [table])).toThrow(expect.objectContaining({ code: 'http.guard.missing' }));
  });
});
```

## Reference {#reference}

- [Module http](../reference/modules/http.md): `HTTP_GUARDS`, `HTTP_MIDDLEWARE` and `middleware`.
- [Module auth](../reference/modules/auth.md) and [Module rbac](../reference/modules/rbac.md): the
  session guard, the permission guard and the permission registry.
- [Module api](../reference/modules/api.md): the API key guard and the permission check of an
  endpoint.
- [Authentication](../security/authentication.md), [Authorization](../security/authorization.md)
  and [Routing](routing.md): the related guides.
