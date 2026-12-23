---
title: Request Lifecycle
sources:
  - modules/kernel/README.md
  - modules/kernel/ts/src/config.mts
  - modules/kernel/ts/src/provider.mts
  - modules/kernel/ts/src/tokens.mts
  - modules/kernel/ts/src/services/app.mts
  - modules/kernel/ts/src/services/manager.mts
  - modules/http/README.md
  - modules/http/ts/src/provider.mts
  - modules/http/ts/src/tokens.mts
  - modules/http/ts/src/services/app.mts
  - modules/http/ts/src/services/dispatch.mts
  - modules/http/ts/src/services/rate.mts
  - modules/http/ts/src/services/context.mts
  - modules/http/ts/src/services/entries.mts
  - modules/http/ts/src/services/node-server.mts
  - modules/cache/ts/src/provider.mts
  - modules/cache/ts/src/services/manager.mts
synced:
  commit: e1eef5e35
  hash: sha256:7958cef1e35aa8f0d17990f850d277b80ec34b62a86d396d60b57cb94252ef6e
---

# Request Lifecycle

- [Introduction](#introduction)
- [Booting the App](#booting-the-app)
  - [Creating the App](#creating-the-app)
  - [Register, Then Boot](#register-then-boot)
  - [Config Sections and Driver Managers](#config-sections-and-managers)
- [Serving the Routes](#serving-the-routes)
  - [The Entry](#the-entry)
  - [The Hono App](#the-hono-app)
- [One Request](#one-request)
  - [The Request Scope](#the-request-scope)
  - [Global Middleware](#global-middleware)
  - [Route Middleware and Guards](#route-middleware-and-guards)
  - [The Handler and the Response](#the-handler-and-the-response)
  - [Errors](#errors)
  - [After the Response](#after-the-response)
- [Stopping the App](#stopping-the-app)
- [Reference](#reference)

## Introduction {#introduction}

A Launchwright server does two things. It boots an app once, and then it answers requests with that
app. This page follows both. It starts at `createApp`, goes through the providers and the config
sections, and then follows one request from `entries.node` to the response.

The running example is the `podcasts` project of [Installation](../getting-started/installation.md).
It serves one route, `GET /episodes`. The route reads a list of episodes through the cache.

## Booting the App {#booting-the-app}

The server entry of an app builds the app, boots it, builds the Hono app and serves it. This is the
whole entry of `podcasts`:

```ts
import { cacheProvider } from '@launchwrighthq/cache';
import { buildHonoApp, entries, httpProvider } from '@launchwrighthq/http';
import { createApp, parseProjectConfig, projectSections } from '@launchwrighthq/kernel';
import projectConfig from '../../../launchwright.config.ts';
import routeTable from './routes.mts';

const env = process.env['LW_ENV'] ?? 'local';
const sections = projectSections(parseProjectConfig(projectConfig), env);

const app = createApp({ providers: [httpProvider, cacheProvider], config: sections, env });
await app.boot();

entries.node(buildHonoApp(app, [routeTable]), Number(process.env['PORT'] ?? 3000), { app });
```

The route table of `podcasts` is one route:

```ts
import { CACHE } from '@launchwrighthq/cache';
import { routes } from '@launchwrighthq/http';
import { loadEpisodes } from './domain/episodes.mts';

export default routes((r) => {
  r.group({ name: 'public', locales: 'none' }, (g) => {
    g.get('/episodes', async ({ ctx }) => ({
      items: await ctx.get(CACHE).wrap('episodes:list', 60_000, loadEpisodes),
    }));
  });
});
```

### Creating the App {#creating-the-app}

`createApp` does the work that needs no I/O. It adds the `kernel` provider when the list has none,
and it refuses two providers with one name (`kernel.provider.duplicate`). It orders the providers by
`requires`. A missing provider fails with `kernel.provider.missing`, and a cycle fails with
`kernel.provider.cycle`. Then it validates one config section for each provider that declares one.
A bad key throws `BootError` here, before any provider runs.

The result is an `App`. It is a container that already holds five bindings: `APP`, `CONFIG`,
`LOGGER`, `EVENTS` and `CLOCK`. The app starts in the lifecycle state `starting`.

A project with several apps passes `app` and `project`, for example
`createApp({ providers, config: sections, app: 'api', project })`. `project` is the parsed config.
The app starts the modules that `apps.api.modules` lists and each module that one of them
requires. It wires their providers and every provider that is not a project module. A started
module with no passed provider fails here with `kernel.module.not_in_app`. `app` without `project`
fails with `kernel.apps.project`, and an unknown app name fails with `kernel.apps.unknown`.

### Register, Then Boot {#register-then-boot}

`app.boot()` runs in two passes over the ordered providers. The first pass calls `register()` of
every provider. A provider binds its services in `register()` and starts nothing. The second pass
calls `boot()` of every provider, in the same order, and awaits each one.

Between the passes, the app runs the boot rules that providers added with `app.bootRule`. A rule
sees the bindings and the config of every module. The last step marks the app booted. The state
becomes `running` when every readiness hold is released.

In `podcasts`, the order is `kernel`, `http`, `cache`. The `register()` of `httpProvider` binds
`LOCALE_RESOLVER`, `RATE_STORE`, `HTTP_MODULE_ROUTES`, `HTTP_SIZING` and `HTTP_CLIENT`. The
`register()` of `cacheProvider` binds `CACHE`. The `boot()` of `cacheProvider` builds every
configured cache driver. The `boot()` of `httpProvider` binds `HTTP_METRICS` and `HTTP_VITALS` when
the `observe` module is present.

A second call of `boot()` returns the first result. A failure in either pass throws a `BootError`
that names the module, the phase and the env file:

```text
Boot failed in module "cache" during boot: <the message of the cause>. Check .env.local.
```

See [Providers](providers.md) for what a provider holds.

### Config Sections and Driver Managers {#config-sections-and-managers}

A provider reads its config section through the `CONFIG` token. The section holds the options of
the module and, for a module with drivers, the default driver and the settings of each driver. The
cache section of `podcasts` uses the default driver `memory` when the project sets nothing. That
driver is for a local run: a deployed environment refuses it.

A driver manager sits behind each driver kind. `CACHE` is a `CacheManager`, which extends the
`Manager` of the kernel. The manager builds a driver on the first call of `driver()` and keeps it.
`checkDrivers()` builds the default driver and every driver that the section lists, so a missing key
fails the boot and not the first request. In an environment of `kernel.deployedEnvs`, it also
refuses a local driver such as `fake`, `log` or `memory`. A driver entry can name its factory with the key
`driver`, so two drivers of one kind run under two names. [Drivers and Contracts](drivers-contracts.md)
explains managers in full.

## Serving the Routes {#serving-the-routes}

### The Entry {#the-entry}

An entry connects a runtime to the Hono app. `entries.node(hono, port, { app })` starts a Node HTTP
server through `@hono/node-server`. The other entries are `cluster`, `workers`, `fastly`, `lambda`
and `bunny`. The Hono app is the same on each runtime. Only the entry changes.

`@hono/node-server` replaces `global.Request` and `global.Response` with its own classes, which
lack newer methods such as `Response.prototype.bytes`. The option `overrideGlobalObjects: false`
or config `http.server.overrideGlobalObjects: false` keeps the platform classes. The option wins.

Before it listens, `serveNode` checks that the process has the role `web`. With `kernel.role` set to
`worker`, it throws `http.serve.role`. When you pass `app`, the entry also takes part in the app
lifecycle: it counts the requests in flight, sets `Connection: close` while the app drains, and
registers a drain hook. `stopOnSignals(app)` runs `app.stop()` on SIGTERM and SIGINT. When the
server listens, the app logs one line `app.start` with `version`, `release` and `port` of the
config section `stamp`. Every answer carries `x-lw-release` with that release.

The Node adapter refuses some requests before Hono runs, such as a path with a backslash
(`/x\internal/x`). It answers them with an empty 400. The option `errorHandler` of `serveNode` gets
that error, and an error that the Hono app throws, and can return the `Response` to send. So the
project answers with its own error body. When it returns nothing, the adapter answers.

Two tokens of that app give the entry Node-level work. The `NODE_MIDDLEWARE` list runs before Hono
on each request, in order, connect style: a middleware answers on `res` or calls `next()`. A throw
or `next(err)` logs `http.node_middleware.failed` and answers 500. Each `NODE_SERVER_HOOKS`
function gets the HTTP server before the first request. The `client` module uses both in a
`lw dev` process: Vite serves the modules there and puts its hot update socket on the server.

### The Hono App {#the-hono-app}

`buildHonoApp(app, tables)` turns the route tables into one Hono app. It runs once, after boot. It
reads the `http` section and the extension tokens `HTTP_GUARDS`, `RATE_POLICIES`, `PAGE_RENDERER`,
`HTTP_METRICS`, `HTTP_VITALS`, `HTTP_MIDDLEWARE`, `HTTP_ERROR_BODY`, `HTTP_MODULE_ROUTES`,
`HTTP_FORWARD_AUTH` and `LOCALE_RESOLVER` when they are bound. For each route it builds the middleware chain and mounts the
route. It mounts the route tables of `HTTP_MODULE_ROUTES` after the project tables. A module adds
its table there in `boot()`, as the `storage` submodule `http` does with `/_lw/storage`.

The build fails fast. Two routes with one method and path throw `http.route.duplicate`. A route that
sets `auth` or `permission` when no guard enforces it throws `http.guard.missing`. In a deployed
environment, an inline rate such as `60/min` throws `kernel.driver.local` when its store counts in
the memory of one process (a `RATE_STORE` with `local` true). This covers a route rate, a
hand-mounted `rateLimit()`, an `api` endpoint rate and config `api.rateLimit`. Add the `ratelimit`
module, which binds `RATE_STORE` to its shared store. The `kernel.allowLocalDrivers` entry
`http.rate.memory` accepts a memory store. The health route is a built-in route unless
`http.health.enabled` is false.

## One Request {#one-request}

A request to `GET /episodes` takes the steps below. The app code does not run any of them by hand.

### The Request Scope {#the-request-scope}

The Hono route calls an internal dispatch function. It first builds the trace of the request: a
W3C `traceparent` and a request id ([Tracing](../basics/tracing.md#the-request-id)). The steps below
run inside that trace, so each log line of the request carries `requestId` and `traceId`. The
function then reads the clock, opens a new scope with `app.createScope()` and builds the
`RequestContext`: the request, the URL, the path parameters, the query, the locale, the peer
address and the env of the runtime entry. It binds the context in the scope as `REQUEST`. Any
service that the request builds with `scoped` lives in this scope.

A handler reads a service with `ctx.get(CACHE)`. The call is `container.get` on the request scope.
A singleton such as `CACHE` comes from the root, so every request shares the one manager.

### Global Middleware {#global-middleware}

The global middleware runs for every request, also for an unknown path. In order:

1. `strictPath`, when `http.strictPath` is true.
2. `originAuth`, when `http.origin` is set.
3. `clientIp`, which finds `ctx.ip` (from `http.clientIpHeader` or `X-Forwarded-For`) and, with
   `http.forwardedHost`, `ctx.host`.
4. `cors`, when `http.cors` or `http.corsRules` is set and the route has no CORS rules of its own.
5. The middleware of `HTTP_MIDDLEWARE`.

### Route Middleware and Guards {#route-middleware-and-guards}

The matched route then runs its own chain. For `GET /episodes` the chain is short, because the group
sets no `auth`. The full order is the CORS rules of the group, when it sets `cors`, then `admission`, `timeout`, the rate limit, `bodyLimit`, `csrf`, the
guards, the group middleware, the route middleware and the `cache` header. With
`bodyLimitAfterMiddleware: true` on the group or the route, `bodyLimit` runs after the route
middleware.

A guard comes from `HTTP_GUARDS`. It looks at the route and returns the middleware that it adds, or
nothing. A route with `auth` or `permission` runs the middleware of each matching guard. After the
guards, a route that sets `auth` and has no actor fails with 401 `auth.required`. The
[Guards](../basics/guards.md) page covers the guards of the `auth` and `rbac` modules.

### The Handler and the Response {#the-handler-and-the-response}

The last step reads the input and calls the handler. `input` is the query, the JSON or form body
and the path parameters in one object. One key with two values in two sources answers 400
`http.input.conflict`. A query name or a form field repeated with two values, such as
`?id=1&id=2`, answers the same 400. The handler gets `{ ctx, input, body }`, where `body` is the
parsed body alone. The return value becomes the response:

| Return value | Response |
|---|---|
| A `Response` | Sent as it is. |
| `undefined` or `null` | 204 with no body. |
| A string | `text/plain`. |
| Any other value | JSON. |

So the `podcasts` route answers `200` with the JSON body `{ "items": [...] }`. The first request
runs `loadEpisodes` and stores the result for 60 seconds. The next requests read the cache. A path
with no route runs the global middleware and a 404 handler. The body is the error `http.not_found`.

### Errors {#errors}

A handler or a middleware that throws never crashes the server. A thrown `HttpError` answers with
its status and the body `{ "error": { "code", "message", ...fields } }`. Any other error answers 500
and writes one log line. When `HTTP_ERROR_BODY` is bound, it shapes the body of every error answer.
A shaper that throws keeps the default body and logs `http.error_body.failed`.

### After the Response {#after-the-response}

Each request ends with the same steps, also after an error. The app disposes the request
scope, which calls `dispose()` on every instance that the scope built. A failure there is logged as
`http.scope.dispose` and never changes the response. The app then counts the answer in the
`http.requests` metric and in the vitals line, when `HTTP_METRICS` and `HTTP_VITALS` are bound.
Last, the answer gets `x-lw-release`, `x-request-id` and the security headers of
`http.securityHeaders` ([Routing](../basics/routing.md#security-headers)).

## Stopping the App {#stopping-the-app}

`app.stop()` ends a running app in three steps. First, the state becomes `draining` and the health
route answers 503, so the load balancer moves traffic away. After `kernel.lifecycle.lameDuckMs`, the
drain hooks run, among them the hook of `entries.node`, which waits for the requests in flight.
Then `shutdown()` runs `shutdown()` of each provider in reverse boot order and disposes the
singletons. For `podcasts`, `cacheProvider` closes the cache drivers there.

## Reference {#reference}

- [Module kernel](../reference/modules/kernel.md): the `kernel` config section and its exports.
- [Module http](../reference/modules/http.md): the `http` section, the entries and the tokens.
- [Module cache](../reference/modules/cache.md): the cache section of the example.
- [Kernel and Container](kernel-container.md) and [Providers](providers.md): the parts of boot.
- [Drivers and Contracts](drivers-contracts.md): the managers that boot checks.
- [Routing](../basics/routing.md) and [Guards](../basics/guards.md): the route table and the guards.
- [Deployment](../getting-started/deployment.md): the drain and the health route in production.
