---
title: Routing
sources:
  - modules/http/README.md
  - modules/http/ts/src/config.mts
  - modules/http/ts/src/services/routes.mts
  - modules/http/ts/src/services/forward-sign.mts
  - modules/http/ts/src/services/forward-auth.mts
  - modules/http/ts/src/drivers/forward-auth/contract.mts
  - modules/http/ts/src/services/security-headers.mts
  - modules/http/ts/src/services/app.mts
  - modules/http/ts/src/tokens.mts
  - modules/storage/README.md
  - modules/http/ts/src/http/health.mts
  - modules/http/ts/src/http/version.mts
  - modules/http/ts/src/testing/index.mts
  - modules/auth/ts/src/routes.mts
  - playground/apps/api/src/routes.mts
  - playground/launchwright.config.ts
synced:
  commit: 616547c53
  hash: sha256:22bc8136d0de57caef4f7f56aff53a086215d0c068ccaca9439f18550784a54f
---

# Routing

- [Introduction](#introduction)
- [Defining Routes](#defining-routes)
  - [Handlers and Pages](#handlers-and-pages)
  - [Route Ids](#route-ids)
- [Route Groups](#route-groups)
  - [Group Options](#group-options)
  - [Nested Groups](#nested-groups)
  - [Route Options](#route-options)
  - [Forward Routes](#forward-routes)
  - [Security Headers](#security-headers)
- [Locale Prefixes](#locale-prefixes)
- [API Groups](#api-groups)
- [Mounting the Route Tables](#mounting-the-route-tables)
- [Module Routes](#module-routes)
  - [Moving and Turning Off Routes](#moving-and-turning-off-routes)
  - [Replacing a Handler](#replacing-a-handler)
  - [Limits of a Module Route](#limits-of-a-module-route)
- [Built-in Routes](#built-in-routes)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

A Launchwright project declares its routes in one file, `apps/api/src/routes.mts`. The file calls
`routes()` from the `http` module and gives each route to a group. The result is a route table. The
table is plain data, so the server, the page renderer, the API catalogue and the console read the
same table. Product code never imports Hono. This page builds the routes of the `podcasts` API
from [Installation](../getting-started/installation.md).

## Defining Routes {#defining-routes}

`routes()` takes a function that gets the route builder `r`. The builder has `get`, `post`, `put`,
`patch` and `delete` for handlers, `page` and `pages` for pages, `group` for a group and `api` for
an API version. A path starts with `/` and names a path parameter with `:name`.

The `podcasts` project starts with one group of system routes:

```ts
// apps/api/src/routes.mts
import { routes } from '@launchwrighthq/http';

export default routes((r) => {
  r.group({ name: 'system', locales: 'none' }, (g) => {
    g.get('/status', () => ({ ok: true }));
  });
});
```

The table is frozen. A bad path or prefix throws `LaunchwrightError` with the code
`http.route.invalid` when the file loads, so a mistake never waits for the first request.

### Handlers and Pages {#handlers-and-pages}

A handler route runs a function or an endpoint object and answers with its result. A page route
names a page file of a client app and answers with an HTML document, rendered on the server by
default. The route table keeps the
kind of each route (`handler` or `page`). The `podcasts` home page and one episode page:

```ts
r.group({ name: 'public', locales: 'prefix' }, (g) => {
  g.page('/', 'home');
  g.page('/episodes/:id', 'episodes/[id]');
});
```

The second argument of `page` is the page name, for example `episodes/[id]`. It selects the file
`apps/client/src/pages/episodes/[id].page.tsx`. [Pages and Loaders](pages-loaders.md) explains the
page files. [Requests and Responses](requests-responses.md) explains the handlers.

### Route Ids {#route-ids}

A route can have a stable `id` in its options. Two routes of one table never share an id, or
`routes()` throws `http.route.invalid`. A module route needs an id, because the project turns it
off or replaces it by that id. A project route needs one when the API catalogue or a log line must
name it.

```ts
g.get('/episodes/:id', getEpisode, { id: 'episodes.get' });
```

## Route Groups {#route-groups}

A group shares options with all its routes. `r.group(options, fn)` gives `fn` a builder for the
group. The `podcasts` API puts the account pages behind a session and leaves the public pages open:

```ts
r.group({ name: 'account', locales: 'none', auth: 'session' }, (g) => {
  g.page('/profile', 'profile');
});
```

### Group Options {#group-options}

| Option | What it does |
|---|---|
| `name` | A name for the group. Nested names join with a dot, for example `account.settings`. |
| `prefix` | A path prefix such as `/feeds`. It starts with `/` and does not end with `/`. Nested prefixes join. |
| `locales` | `prefix` adds `/<locale>` before each path. `none` is the default. |
| `auth` | The auth methods, for example `session` or `['session', 'api-key']`. [Guards](guards.md) enforce them. |
| `permission` | The permission leaf that a guard checks. |
| `middleware` | A list of middleware for each route. An outer group runs first. |
| `ssr` | `false` renders the pages of the group in the browser, and `true` on the server. The innermost group that sets it wins over the app value `apps.<name>.ssr`, and a page export `ssr` wins over the group. Without it, the app value applies. |
| `app` | The client app that renders the pages, for example `console`. |
| `rateLimit` | A rate such as `60/min`, or the name of a `ratelimit` policy. See [Rate Limiting](rate-limiting.md). |
| `cache` | A `Cache-Control` value for GET and HEAD answers that have none. |
| `csrf` | `true`, `'origin'` or `false`. The default comes from config `http.csrf`. |
| `csrfOrigin` | The `origins`, `sameHost` and `httpsHosts` of the `'origin'` check. Each key replaces the key of config `http.csrfOrigin`. |
| `cors` | The CORS rules of the group, or `false` for none. They replace config `http.cors`. |
| `bodyLimit`, `timeout` | The largest request body and the longest time for an answer, in milliseconds. |
| `bodyLimitAfterMiddleware` | `true` runs `bodyLimit` after the route middleware, so a middleware of the group can answer an oversized request first. Default `false`. |
| `admission` | The admission class, for example `critical` or `bulk`. |
| `og` | The og:image option of the pages. The `seo` module reads it. |
| `csp` | The `Content-Security-Policy` of the routes, or `false` for none. It replaces `http.securityHeaders.contentSecurityPolicy`. See [Security Headers](#security-headers). |

### Nested Groups {#nested-groups}

A nested group inherits every option of its parent and changes only the options it names. The
`podcasts` API has a feed area with a cache header and a bulk export in the same group:

```ts
r.group({ name: 'feeds', prefix: '/feeds', cache: 'public, max-age=300' }, (g) => {
  g.get('/:podcastId', getFeed, { id: 'feeds.get' });
  g.group({ name: 'export', admission: 'bulk', timeout: 120_000 }, (e) => {
    e.get('/:podcastId/export', exportFeed, { id: 'feeds.export' });
  });
});
```

The route `feeds.export` has the path `/feeds/:podcastId/export`, the name `feeds.export`, the
cache header of the parent and the admission class `bulk`.

### Route Options {#route-options}

A route can override `auth`, `permission`, `rateLimit`, `cache`, `csrf`, `bodyLimit`,
`bodyLimitAfterMiddleware`, `timeout`, `admission` and `csp`, and can add `middleware`. The route options run last and win over the group.

`body: 'raw'` leaves the request body unread. `input` then holds the query and the path values only,
and the handler reads `ctx.req` itself, for example to answer bad JSON in its own format. The
partner webhook of the playground turns the CSRF check off for one route:

```ts
g.post('/hooks/partner', receivePartner, { csrf: false });
```

### Forward Routes {#forward-routes}

`r.forward` sends every request under a prefix to a process of another app, such as a Python app.
The `podcasts` project keeps its report export in the Python app `studio`:

```ts
r.forward({ name: 'studio', prefix: '/api/studio', target: 'studio.serve', auth: 'session', csrf: 'origin', rateLimit: 'console' });
```

`target` is `<app>.<process>`. The group adds one route for each of `GET`, `POST`, `PUT`, `PATCH`
and `DELETE` on `<prefix>/*`. Node runs the route checks first: admission, rate limit, body limit,
CSRF and the guards. A failure answers at Node, and the app process gets no request. `auth` is
`session`, `api-key`, `['session', 'api-key']` or not set. Any other auth method, such as an
OAuth token, throws `http.route.invalid`, because its actor would reach the app process with every
right of its user.

Node removes each incoming `x-forwarded-*` header and each header that the forward auth driver
owns. The driver tells the app process who sent the request. Config `http.forward.auth` names it,
and the default `hmac` driver adds `x-lw-actor` with the user, the session, the tenant and `via`,
and `x-lw-actor-sig`, an HMAC-SHA256 with the key `http.forward.key`. A session or a tenant that the actor does not have is
null. An API key actor also carries `scopes`, the permission leaves of the key after the scope
aliases of the `api` module, and its signature has the label `v2`, not `v1`. A Python app older
than 0.9.0 refuses `v2` with 401, so it never grants every leaf of the key's user. The key
has 32 characters or more (`FORWARD_KEY_MIN`), and the config check refuses a shorter key at
`forward.key`. Node streams both bodies, and the answer keeps its status and its headers. A call
that fails answers 502 `http.forward.unreachable`. The Python side reads the actor with
`current_actor`, as [Guards](guards.md#python-behind-a-forward-route) shows.

A project adds its own forward auth driver, for example one that sends a token that a gateway in
front of the app process checks. The driver implements `ForwardAuthDriver`: `owned` lists the
headers it sets, and `headers(req)` gives them for one request. Add it to `HTTP_FORWARD_AUTH`
with `extend()`, and name it in config. `http.forward.drivers.<name>` holds its config. The app
process then checks the headers itself, because `current_actor` reads the `hmac` headers only:

```ts
app.get(HTTP_FORWARD_AUTH).extend('gateway', (cfg) => new GatewayForwardAuth(String(cfg['token'])));
// config: http: { forward: { auth: 'gateway', drivers: { gateway: { token } }, targets } }
```

`forwardAuthContract()` of `@launchwrighthq/http/testing` is the contract suite of the driver kind
`http.forward-auth`. Run it on your driver.

`http.forward.targets` gives the base URL of each target, for example
`{ 'studio.serve': 'http://studio:8000' }`. `lw dev` and a `compose-ssh` deploy target put this map
as JSON in `LW_HTTP_FORWARD_TARGETS` of each process of a `node` app. A module reads no env, so
the project config reads the variable with `forwardTargets`:

```ts
import { forwardTargets } from '@launchwrighthq/http';

// in defineConfig({ modules: { ... } })
http: { forward: { key: process.env['HTTP_FORWARD_KEY'], targets: forwardTargets(process.env) } },
```

`forwardTargets(env)` gives `{}` when the variable is unset or blank. It also gives `{}` for the
marker that the env probe of `lw apps contract` puts in a key that `env.toml` declares, so the
config needs no probe check of its own. It throws
`http.forward.targets` when the text is not a JSON object, or when an entry is not
`<app>.<process>` with an `http` or `https` base URL. `lw new` and `lw add http` write the
`targets` line and the import into `launchwright.config.ts`.

### Security Headers {#security-headers}

Every answer of `buildHonoApp` carries five security headers, a 404 and an error answer too. Config
`http.securityHeaders` sets each value, and `false` sends no such header:

| Key | Header | Default |
|---|---|---|
| `contentSecurityPolicy` | `Content-Security-Policy` | `frame-ancestors 'self'; object-src 'none'; base-uri 'self'` |
| `strictTransportSecurity` | `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`, in a deployed environment only |
| `contentTypeOptions` | `X-Content-Type-Options` | `nosniff` |
| `referrerPolicy` | `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `frameOptions` | `X-Frame-Options` | `SAMEORIGIN` |

The default policy limits framing, plugins and the base URL, and leaves scripts and styles to the
project. A group or a route option `csp` replaces the policy for its routes, and `csp: false`
sends none. A response that sets one of the headers itself keeps its value. The `edge` module sets
its own headers in the same way. A player page that a partner site frames allows one framing origin:

```ts
r.get('/embed/player', embedPlayer, { csp: "frame-ancestors 'self' https://partner.example" });
```

A Mini App document under its mount sends the configured policy with `https://web.telegram.org`
added to `frame-ancestors`, because Telegram Web shows a Mini App in a frame. Browsers ignore
`X-Frame-Options` when the policy names `frame-ancestors`. `withFrameAncestors(policy, sources)`
of `@launchwrighthq/http` gives the same policy for another framed document.

## Locale Prefixes {#locale-prefixes}

`locales: 'prefix'` adds the segment of each supported locale to every path of the group. The
route `/episodes/:id` of the `public` group answers at `/en/episodes/42`. These rules apply:

- The bare root `/` answers 302 to the locale of the request. The `lw_locale` cookie wins, then
  `Accept-Language`, then the default. The answer has `Vary: Accept-Language, Cookie`. This route
  exists only when your tables have no `GET /` of their own.
- A locale segment in the wrong case answers 301 to the right case: `/PT-BR/x` goes to `/pt-br/x`.
- A trailing slash on a GET or HEAD path answers 301 to the path without it, when that path exists.
- An unknown locale segment answers 404.

With `locales: 'none'`, the locale comes from `LOCALE_RESOLVER`. The default resolver supports
`en` only. The `i18n` module binds a resolver for the locales of the project. See
[Localization](../digging-deeper/localization.md).

## API Groups {#api-groups}

`r.api({ version: 'v1' }, fn)` is a group for an API version. It puts its routes under `/v1`, sets
`locales: 'none'` and gives each route its `version`. The version name matches
`[a-z0-9][a-z0-9.-]*`, or `routes()` throws `http.route.invalid`. The builder of an API group has
no `page`. The `podcasts` episodes API:

```ts
import * as episodes from './http/episodes.mts';

r.api({ version: 'v1', auth: ['session', 'api-key'] }, (a) => {
  a.get('/episodes', episodes.listEpisodes, { id: 'episodes.list' });
  a.get('/episodes/:id', episodes.getEpisode, { id: 'episodes.get' });
  a.post('/episodes', episodes.createEpisode, { id: 'episodes.create' });
  a.post('/episodes/:id/publish', episodes.publishEpisode, { id: 'episodes.publish' });
});
```

With `path: false`, the routes carry the version and their path has no version segment.
[API Versions](api-versions.md) explains how a version retires and how the catalogue uses the
group.

## Mounting the Route Tables {#mounting-the-route-tables}

`buildHonoApp(app, tables)` turns the tables into one Hono app. Give it the project table and the
tables of the modules. Each request gets its own container scope with `REQUEST` bound, and the
scope ends after the response. `entries.node` serves the app and drains it on SIGTERM:

```ts
// apps/api/src/main.mts
import { buildHonoApp, entries } from '@launchwrighthq/http';
import table from './routes.mts';

const hono = buildHonoApp(app, [table]);
entries.node(hono, 3000, { app });
```

`buildHonoApp` checks the tables at build time. Two routes with one method and path throw
`http.route.duplicate`. A route with `auth` or `permission` and no guard for it throws
`http.guard.missing`. Page routes need `PAGE_RENDERER`. Without it, `buildHonoApp` does not mount
them and writes one log line. See [Request Lifecycle](../architecture/request-lifecycle.md) for
the order of a request.

## Module Routes {#module-routes}

A module that serves HTTP gives its routes as a module table with `moduleRoutes(module, fn)`.
Each route of a module table has an `id`. The project moves the prefix, turns off a route or
replaces its handler through the config section of the module. The `auth` module declares:

```ts
// modules/auth/ts/src/routes.mts (shape)
export default moduleRoutes('auth', (r) => {
  r.group({ prefix: '/auth', locales: 'none' }, (g) => {
    g.post('/magic-link', requestMagicLink, { id: 'magic-link.request' });
  });
});
```

### Moving and Turning Off Routes {#moving-and-turning-off-routes}

The `routes` key of a module section takes `prefix`, `disable`, `replace` and, in `auth` and `api`,
`options`. The playground moves
the `auth` routes under `/account/auth` and turns off the password sign-in:

```ts
// launchwright.config.ts
auth: {
  routes: { prefix: '/account/auth', disable: ['password.sign-in'] },
},
```

The prefix replaces the prefix of each outermost group of the module. An id that the module does
not have throws `http.route.unknown` and lists the known ids.

### Replacing a Handler {#replacing-a-handler}

`replace` maps a route id to a new handler. The playground replaces the magic link request with
its own function:

```ts
auth: {
  routes: {
    prefix: '/account/auth',
    disable: ['password.sign-in'],
    replace: { 'magic-link.request': requestMagicLink },
  },
},
```

Only a handler route can be replaced. A page route throws `http.route.replace`.

### Limits of a Module Route {#limits-of-a-module-route}

`options` sets the limits of a route of `auth` or `api` by its id:

```ts
api: {
  routes: { options: { mcp: { admission: 'bulk', bodyLimit: '2mb', timeout: 60_000 } } },
},
```

The keys are `admission`, `rateLimit`, `bodyLimit` and `timeout`. Another key, such as `auth`, fails
boot.

## Built-in Routes {#built-in-routes}

The `http` module adds two routes of its own. `GET /health` answers
`{ ok, state, version, release, checks }` with 200 when the app runs and every health check passes,
and with 503 otherwise. Config `http.health.path` moves it, and `http.health.enabled: false` turns
it off. The Python `create_app` of `launchwright.http` answers the same path, with the same body,
from the checks of the Python `HealthRegistry`. `GET /version` answers `{ version, release, commit, builtAt }` of the kernel config section
`stamp`, with no auth and `cache-control: no-store`. `http.version.enabled: false` turns it off for
a project with its own `/version`.

A module adds its own route table to every app through the token `HTTP_MODULE_ROUTES`.
`buildHonoApp` mounts each such table after the project tables. The `storage` module adds
`GET` and `PUT /_lw/storage/*` this way, for signed local storage files. The routes exist only
when the `local` storage driver has a `signingKey`. Config `storage.http.prefix` moves them. The
old keys `http.storage` and `http.routes` fail at boot with "moved to storage.http". See
[File Storage](../digging-deeper/file-storage.md).

Every answer of every route carries `x-lw-release` with the release id of the stamp, errors
included. See [Versioning and Releases](../operations/versioning.md).

## Testing {#testing}

`buildHonoApp` returns a Hono app, and `hono.request(path, init, env)` calls it without a socket.
`@launchwrighthq/http/testing` gives `fixedSizingProvider`, which binds a fixed CPU and memory
size, so the test reads no cgroup file of the host. This test checks the group prefix of the
`podcasts` routes:

```ts
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

describe('podcasts routes', () => {
  let app: App;

  afterEach(async () => {
    await app.shutdown();
  });

  it('serves a group route under its prefix', async () => {
    app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
    await app.boot();
    const table = routes((r) => {
      r.group({ name: 'feeds', prefix: '/feeds' }, (g) => {
        g.get('/:podcastId', ({ input }) => input);
      });
    });
    const res = await buildHonoApp(app, [table]).request('/feeds/p1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ podcastId: 'p1' });
  });
});
```

## Reference {#reference}

- [Module http](../reference/modules/http.md): exports, config keys and the `http` env.
- [Module api](../reference/modules/api.md): the catalogue that reads the route table.
- [CLI commands](../reference/cli.md): `lw contract` reads the route table.
- [Guards](guards.md), [Requests and Responses](requests-responses.md) and
  [API Versions](api-versions.md): the other pages about the route table.
