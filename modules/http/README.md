# http

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `http` module gives route groups, middleware and one Hono app that runs on Node, Cloudflare
Workers, Fastly Compute, AWS Lambda and Bunny Edge Scripting. It also gives `safeFetch`, a `fetch`
with an SSRF and DNS rebinding guard. Spec sections 2.13, 2.14, 2.15 and 2.26 describe it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/http` | `import { routes, buildHonoApp, entries } from '@launchwrighthq/http'` |
| Python | `launchwright-http` | `from launchwright.http import create_app, safe_fetch, rate_limit` |

Product code uses the route-group API only. It never imports Hono. A later router change stays
inside this module.

The TypeScript server logs the route template, such as `/orders/:id`, and the error code or type
when a handler fails. It omits request parameters, query strings and exception messages. It uses
`unmatched` when the request matched no route. The same rules apply to late errors after a timeout.

## What it gives

| TS | What it does |
|---|---|
| `routes(fn)` | Builds the route table of a project. The table is data. |
| `RouteBuilder`: `group`, `api`, `page`, `pages`, `get`, `post`, `put`, `patch`, `delete` | Adds groups and routes. A nested group inherits the options of its parent. |
| `moduleRoutes(module, fn)`, `applyRouteConfig(table, { prefix, disable, replace, options })` | The routes of a module. The project moves the prefix, turns off a route, replaces its handler or sets its limits by route id. |
| `routeLimitsConfig`, `RouteLimits` | The zod schema of one entry of `options`: `admission`, `rateLimit`, `bodyLimit` and `timeout`. A module puts it in its config section. |
| `middleware(fn)` | Declares a middleware `(ctx, next) => Promise<Response>`. |
| `buildHonoApp(app, tables)` | Builds the Hono app. Each request gets its own container scope with `REQUEST` bound. The scope is disposed after the response. |
| `entries.node`, `cluster`, `workers`, `fastly`, `lambda`, `bunny` | The entry of each runtime. `node` drains through the app lifecycle. |
| `readSizing`, `Admission`, `defaultAdmissionClasses` | Container sizing from cgroup and the admission classes. |
| `createHttpClient`, `HTTP_CLIENT` | The shared HTTP client with retry, backoff and a total deadline. |
| `safeFetch(url, init)`, `createSafeFetch(deps)` | A `fetch` that refuses private addresses. |
| `checkPublicUrl(url, opts?)` | The address check of `safeFetch` without a request. |
| `rateLimit('60/min')`, `MemoryRateStore`, `RateStore`, `isRateSpec` | A fixed window limiter. |
| `cors`, `csrf`, `clientIp`, `bodyLimit`, `timeout` | Middleware factories. |
| `staticFiles({ dir, prefix, immutable, revalidate, maxAge, exclude, fallback })` | Serves the files of a build folder for GET and HEAD. A file under `assets/` gets `public, max-age=31536000, immutable`, a file under a folder of `revalidate` (default `['~partytown/']`) gets `no-cache`, another file `max-age=300`. With `fallback: { file, except }`, a request that accepts `text/html` and that no route answers gets `index.html` with `Cache-Control: no-store`. A path that a route owns, a forward route too, keeps its answer, and a path under `except` (default `['/api']`) keeps its 404. `fallback.headers` is a `DocumentHeaders` function `(html) => Record<string, string>`: its headers go on each answer that sends the document and on no file answer, and `Content-Type`, `Content-Length` and `Cache-Control: no-store` stay. The function runs again only when the change time or the size of the document changes. A file answer streams from one open handle in 64 KiB reads, and its `Content-Length` comes from `fstat` of that handle. No `Range` request is served: a range request gets the whole file. |
| `WEB_DOCUMENT_HEADERS` | A token of type `DocumentHeaders`. A node app binds it, and the mount of the build of a client-rendered web app (module `client`) sends its headers with the document. Without a binding the document has `no-store` and the headers of `http.securityHeaders`. A header that the binding gives wins over the same header of `http.securityHeaders`. |
| `documentCsp(html, { img, media, connect, script, worker })` | The `Content-Security-Policy` of a document: `default-src 'self'; script-src 'self' <one sha256 source per inline script> <script>; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: <img>; media-src 'self' blob: <media>; connect-src 'self' <connect>; worker-src <worker>; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`. The last four directives hold in every policy, so a bound policy keeps the `object-src` and `base-uri` of the default `http.securityHeaders` policy. A script with `src` and a script with no text get no hash. The policy has a `worker-src` directive only when `worker` holds a source, and that directive holds exactly those sources. Each extra source is an `http` or `https` origin with no path, such as `https://media.example.com`, or an origin with one leading wildcard label, such as `https://*.google-analytics.com`. A `script` source may hold a path, such as `https://www.googletagmanager.com/gtag/`, but no query. `worker` also takes `'self'` and `blob:`, and `script` takes `'unsafe-eval'`. Another value throws `http.csp.invalid`: a wildcard in another place, a wildcard on a single-label host or an IP address, and a keyword in another directive. `ga4CspSources(cfg)` of `@launchwrighthq/analytics/ga4` gives the sources of the GA4 tag in this shape. Bind it as `app.instance(WEB_DOCUMENT_HEADERS, (html) => ({ 'content-security-policy': documentCsp(html, { media: [storeOrigin] }) }))`. |
| `LocaleResolver`, `createLocaleResolver`, `defaultLocaleResolver` | Finds the locale of a request. The default supports `en` only. |
| `HttpError` | An error with a status. The body is `{ "error": { "code", "message", ...fields } }`. |
| `originAuth`, `strictPath`, `csrfOrigin`, `TRUSTED_PROXY_PRESETS` | Origin auth from the edge, the ambiguous path check, the origin CSRF check and the proxy presets. |
| Tokens `HTTP_ERROR_BODY`, `REQUEST`, `LOCALE_RESOLVER`, `RATE_STORE`, `RATE_POLICIES`, `HTTP_GUARDS`, `PAGE_RENDERER`, `HTTP_MIDDLEWARE`, `HTTP_METRICS` | Extension points for other modules. |
| `counterMetrics(sink)`, `statusClass(status)` | The request counter that `HTTP_METRICS` holds with the `observe` module. |
| `RELEASE_HEADER`, `withRelease(res, release)`, `versionRoutes()`, `VERSION_PATH` | The release header and the version route. See "Release and version". |
| `forwardTargets(env)`, `FORWARD_TARGETS_ENV` | Reads `http.forward.targets` from `LW_HTTP_FORWARD_TARGETS` for the project config. See "Forward routes". |
| `CLIENT_HEADER`, `parseClientHeader(value)` | Reads `x-lw-client: <surface>/<version>/<release>`. A malformed value gives `undefined` and never throws. |

### Handlers

A handler is a function or an object with a `handle` function. The object can carry more data,
such as the summary and schemas of an `api` endpoint. The route table keeps the object, so the
`api` module reads that data. Both forms get `{ ctx, input, body }`:

- `ctx` is the `RequestContext`: `req`, `url`, `params`, `query`, `locale`, `actor`, `ip`,
  `container` and `get(token)`.
- `input` is the query, the JSON or form body and the path parameters in one object. The table
  below gives the cases.
- `body` is the parsed JSON or form body alone, or `undefined` when the request has none. The body
  is read from a clone, so `ctx.req` stays readable for a raw-body check.

| Case | Answer |
|---|---|
| A key in one source only. | Merged. |
| A key in two sources with equal values. A body value is equal when it is a string, a number or a boolean whose `String()` form equals the query or path string. | Merged. |
| A key in two sources with other values, or a body object, array or `null` against a string. | 400 `http.input.conflict`. The message names the key and the two sources, and no value. The answer also has `key` and `sources`. |
| A query name or a form field repeated with two values, such as `?id=1&id=2`. A repeat with one value is merged. | 400 `http.input.conflict`. The message names the key and its source, and no value. `sources` names that source twice. |
| A JSON body that is not an object. | `input` is the body. No compare runs. |

The return value becomes the response. A `Response` stays as it is. `undefined` gives 204. A string
gives text. Any other value gives JSON. A thrown `HttpError` gives its status. Any other error gives
500 and one log line.

### Group options

`name`, `prefix`, `locales`, `auth`, `permission`, `middleware`, `ssr`, `app`, `rateLimit`, `cache`,
`csrf`, `csrfOrigin`, `cors`, `bodyLimit`, `bodyLimitAfterMiddleware`, `timeout`, `admission` and `og`. A route can override `auth`, `permission`,
`rateLimit`, `cache`, `csrf`, `bodyLimit`, `bodyLimitAfterMiddleware`, `timeout` and `admission`, and can add middleware. The route option `body: 'raw'` leaves the request
body unread: `input` holds the query and the path values, `body` is undefined, and the handler reads
`ctx.req`, also when the body is bad JSON. `r.api({ version: 'v1' })` puts its routes
under `/v1` and gives each route `version`. With `path: false` the routes carry the version and
the path has no version segment. A handler object can hold `body: 'raw'` in place of the route
option. The `api` module adds the 410, `Deprecation` and `Sunset`
rules of spec 2.15.

`cors` on a group sets the CORS rules of its routes (`CorsOptions`, or `false` for none). They
replace config `http.cors` for these routes, also for the preflight: `buildHonoApp` mounts an
`OPTIONS` route for each path of such a group. An inner group replaces the rules. See "CORS".

`og` is the og:image option of spec 2.32: `{ template, props(data) }` and any other keys, typed
`GroupOg`. Each route of the group carries it as `og`, and an inner group replaces it. `http` does
not read it. The `seo` module does, so `http` depends on neither `seo` nor `renderer`.

The middleware of a route runs in this order: `admission`, `timeout`, `rateLimit`, `bodyLimit`, `csrf`, the
guards, the group middleware (outer group first), the route middleware, then the `cache` header.
`bodyLimitAfterMiddleware: true` on a group or a route moves `bodyLimit` behind the route middleware.
A middleware of the group can then answer an oversized request (for example 404 or 451) before the
limit answers 413 `http.body.too_large`. The default is false. Config `http.bodyLimitRefusal`
sets the answer of the limit, for example `{ status: 400, code: 'bad_request' }`. The option of
`bodyLimit(size, refuse)` is `BodyLimitRefusal`.

Before them, every request runs `clientIp`, the CORS rules of config (when configured) and
`HTTP_MIDDLEWARE`.

`auth` and `permission` each need a guard. A guard returns `{ middleware, enforces }`, where
`enforces` lists `auth`, `permission` or both. A route that sets `auth` needs a guard that enforces
`auth`, and a route that sets `permission` needs a guard that enforces `permission`, so one gate never
stands in for the other. The `auth` and `rbac` modules bind guards in `HTTP_GUARDS`.
A route that sets `auth` or `permission` with no guard that handles it fails `buildHonoApp` with
`http.guard.missing`. Page routes need `PAGE_RENDERER`. Without it, `buildHonoApp` does not mount
them and writes one log line.

### Locales

`locales: 'prefix'` adds `/<segment>` of each supported locale to every route of the group.

- The bare root `/` gives 302 to the locale of the request: the `lw_locale` cookie, then
  `Accept-Language`, then the default. The response has `Vary: Accept-Language, Cookie`.
- A locale segment in the wrong case gives 301 to the right case: `/PT-BR/x` goes to `/pt-br/x`.
- A trailing slash on a GET or HEAD path gives 301 to the path without it, when that path exists.
- An unknown locale segment gives 404.

`locales: 'none'` gives `ctx.locale` from `LOCALE_RESOLVER.resolve(req)`. The `i18n` module binds
its own resolver.

### Module route tables

`HTTP_MODULE_ROUTES` holds route tables that modules add to every app. The `http` provider binds
an empty list, a module adds its table in `boot()`, and `buildHonoApp` mounts each table after the
project tables. The `storage` submodule `http` adds `/_lw/storage` this way (see the `storage`
README).

### Inline rates in a deployed environment

An inline route rate such as `60/min` counts in the store of the `ratelimit` module when it is
bound. Without it, the rate counts in `RATE_STORE`. In a deployed environment, `buildHonoApp`
refuses a `MemoryRateStore` there with `kernel.driver.local`. Add the `ratelimit` module with a
shared store, bind `RATE_STORE` to a shared store, or add `http.rate.memory` to
`kernel.allowLocalDrivers`.

### Forward routes

`r.forward({ name, prefix, target, auth, csrf, rateLimit })` sends every request under `prefix` to
an app process, such as a Python app (spec 2.9.1). `target` is `<app>.<process>`, for example
`admin.serve`. The group adds one route per method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`) on
`<prefix>/*`. It takes the other group options too, such as `permission`, `bodyLimit` and `timeout`.
`auth` is `session`, `api-key`, `['session', 'api-key']` or not set, in the group or in a parent
group. Any other auth method, such as an OAuth token, throws `http.route.invalid`, because its
actor would reach the app process with every right of its user.

1. Node runs the route checks first: admission, rate limit, body limit, CSRF and the guards. A
   failure answers at Node, and the app process gets no request.
2. Node removes each incoming `x-lw-actor`, `x-lw-actor-sig`, `x-forwarded-*`, `forwarded` and
   hop header. It sets `x-forwarded-for`, `x-forwarded-host` and `x-forwarded-proto` itself.
3. Node adds `x-lw-actor`, base64url of the JSON `{ userId, sessionId, tenantId }`. A
   `sessionId` or a `tenantId` that the actor does not have is null. The JSON adds `via` when the
   actor has one (`session` or `api-key`). An API key actor (`via: 'api-key'`) adds `scopes`: the
   `scopeLeaves` that the api-key guard of the `api` module sets, each scope through
   `api.scopes.aliases`. An API key actor without `scopeLeaves` throws `http.forward.scopes`. A
   request with no actor gets no `x-lw-actor`.
4. Node adds `x-lw-actor-sig: t=<unix seconds>,v1=<hex>`. The hex is HMAC-SHA256 with the key
   `http.forward.key` over `<t>\n<METHOD>\n<path with query>\n<x-lw-actor value>`. An actor with
   `scopes` signs the same message as `v2=<hex>`, so a Python app of 0.7 or older refuses it with
   401 and never grants every leaf of the key's user. The key has `FORWARD_KEY_MIN` (32)
   characters or more. The config schema refuses a shorter key with an issue at `forward.key`
   (`must be 32 characters or more`). `signActor` throws `http.forward.key`.
5. Node streams the request body and the response body. The response keeps its status and its
   headers, `Cache-Control` and each `Set-Cookie` included.

`fixtures/golden/forward/actor-signature.json` holds the shared vector: a key, a time, a method,
a path, and per actor the header and the signature. `cases` holds actors without `via`, and
`viaCases` holds a session actor with `via` and two API key actors under `v2`. The TS tests sign
it, and the Python tests verify it.

`http.forward.targets` gives the base URL of each target: the dev port in `lw dev`, the service
name in a `compose-ssh` target. `buildHonoApp` throws `http.forward.target` for a target without an
address, and `http.forward.key` when the key is not set. A call that fails answers 502
`http.forward.unreachable` and logs `http.forward.failed`. The route `timeout` aborts the call.

`lw dev` and a `compose-ssh` deploy target set `LW_HTTP_FORWARD_TARGETS` (`FORWARD_TARGETS_ENV`)
on each process of a `node` app (spec 2.9.1, step 5). Its value is the JSON of the targets map,
such as `{"admin.serve":"http://127.0.0.1:4101"}`. A module reads no env, so the project config
reads the variable with `forwardTargets(process.env)`:

```ts
import { forwardTargets } from '@launchwrighthq/http';

// in defineConfig({ modules: { ... } })
http: { forward: { key: process.env['HTTP_FORWARD_KEY'], targets: forwardTargets(process.env) } },
```

`forwardTargets(env)` gives `{}` when the variable is unset or blank. It also gives `{}` for the
marker that the env probe of `lw apps contract` gives a key that env.toml declares, so the config
needs no probe check of its own. It throws
`http.forward.targets` when the text is not a JSON object, or when an entry is not
`<app>.<process>` with an `http` or `https` base URL. The message names the entry and never the
URL. The name of the key variable is the project's choice.

`lw new` and `lw add http` write `http: { forward: { targets: forwardTargets(process.env) } }` and
the import line into `launchwright.config.ts`. They come from `stub_config` and `stub_imports` in
`[contributes]` of `module.toml`.

## Errors

A thrown `HttpError` answers `{ "error": { "code", "message", ...fields } }`. `fields` are more
facts for the caller, such as `{ retryAfter: 30 }` or the invalid input fields. A field never
replaces `code` or `message`.

`HTTP_ERROR_BODY` shapes the body of every error answer: a thrown error, a 500, the 404 of an
unknown path, and an `errorBody` of a middleware or a guard. It gets the facts (`status`, `code`,
`message`, `fields`) and the request context, and returns the JSON body, or undefined for the
default body. The status and the headers stay. A shaper that throws keeps the default body and
logs `http.error_body.failed`. The `api` module binds it for the error body and the error codes of
a route group.

## Behind an edge

`http.origin` turns on origin auth. The edge adds the header `origin.header` with a value of
`origin.secrets` to each request it sends on. A request to a path under `origin.paths` without a
valid value gets 403 `http.origin.denied`, so a caller that found the origin address cannot skip
the edge. Paths under `origin.exempt` (a provider webhook, an admin caller) and the health route
pass without it. Two secrets let a rotation run without a gap. Each value is compared with
`safeEqual`.

`http.clientIpHeader: { name, peers }` takes the client address from a header that the edge
writes, such as `cf-connecting-ip`. `clientIp` reads it only when the direct peer is in `peers`
(addresses, CIDR ranges or presets such as `cloudflare`) and the value is an IP address. Put the
proxy that sits between the edge and the app in `peers` too. Any other request takes the
`X-Forwarded-For` walk through `trustedProxies`. The option of `clientIp` is
`header: ClientIpHeader`. `trustedProxies` alone decides the trace rules.

`http.forwardedHost: true` sets `ctx.host` from `X-Forwarded-Host` when the peer is a trusted proxy
or the request carries a valid origin secret. The last value of the header counts, because the
nearest proxy wrote it. Without it, `ctx.host` is the host of the request URL. The `tenancy`
resolvers read `ctx.host`.

`http.strictPath: true` refuses a path that a proxy rule and the router could read in two ways: a
backslash, `%2f`, `%5c`, `//`, or a `.` or `..` segment, raw or encoded. It reads the raw target on
Node (`ctx.target`). The answer is 400 `http.path.ambiguous`.

## CORS

Config `http.cors` is one rule for every path. Config `http.corsRules` holds rules by path prefix
(`CorsPathRule`: `paths` and the keys of `CorsOptions`). The first rule with a prefix of the
request path applies, and a path that no rule matches gets `http.cors`. A prefix is plain text, so
`/mcp` also matches `/mcpx`. A rule with `origins: []` grants no origin. A route group with `cors`
skips both. Three keys of a rule change its answers:

| Key | Default | Meaning |
|---|---|---|
| `preflightStatus` | `204` | The status of a granted preflight, 200 to 299. Another value throws `http.cors.invalid`. |
| `ungranted` | `'refuse'` | The answer to an `OPTIONS` with no grant: no `Origin`, another origin, or no `Access-Control-Request-Method`. `'refuse'` answers a preflight from another origin with 403 `http.cors.origin`, and the route answers the rest. `'empty'` answers `preflightStatus` with no CORS headers. |
| `grantErrors` | `false` | `true` sends the grant headers on the error answer of a step that throws after the CORS step: a guard, a rate limit, the body limit, the CSRF check, a middleware or the handler. Without it, a group rule grants only an answer that a step returns, and a config rule also grants an error of the route chain, but not an error of `HTTP_MIDDLEWARE`. |

## CSRF modes

| Mode | Check |
|---|---|
| `true` | The double-submit cookie: an unsafe request with cookies sends `x-csrf-token` equal to the `__Host-lw_csrf` cookie, else 403 `http.csrf.invalid`. |
| `'origin'` | For clients that send no CSRF header. A write gets 403 `http.csrf.origin` when its `Origin` is not the request host (`ctx.host`) or an allowed origin, or when `Sec-Fetch-Site` is `cross-site`. A write with a body that is not JSON gets 415 `http.csrf.media_type`, except on an upload route. |
| `false` | No check. |

An upload route has a handler with `body: 'raw'` and `upload`, as an `api` endpoint with `upload`. A
form on another site can send a file with no preflight, so with `'origin'` an upload must name its
origin: an allowed `Origin`, or `Sec-Fetch-Site: same-origin`. Without both, it gets 403
`http.csrf.origin`.

Config `http.csrfOrigin` and the group option `csrfOrigin` (`CsrfOriginOptions`) set the origin
check. A key of the group replaces the same key of config, and an inner group replaces the group.

| Key | Default | Meaning |
|---|---|---|
| `origins` | the origins of the CORS rule of the route | The origins that may write. When it is set, the CORS rules give no origin. |
| `sameHost` | `true` | An origin of the request host may write, with any scheme. `false` admits only `origins`. |
| `httpsHosts` | `[]` | Hosts, such as `admin.example.com`, whose origin may write only with the `https` scheme. |

For example, `csrfOrigin: { sameHost: false, origins: ['https://admin.example.com'] }` on a
console group admits that one origin, and refuses `http://admin.example.com` and another port.

## safeFetch

`safeFetch` refuses a URL whose host is, or resolves to, one of these addresses:

- loopback `127.0.0.0/8` and `::1`
- private `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` and IPv6 ULA `fc00::/7`
- link-local `169.254.0.0/16` (with `169.254.169.254`) and `fe80::/10`
- CGNAT `100.64.0.0/10`, and `0.0.0.0/8`, multicast and reserved ranges
- documentation `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` and `2001:db8::/32`, and the
  discard prefix `100::/64`
- all of 6to4 `2002::/16`, because it carries an IPv4 address that can be private
- all of the local-use NAT64 prefix `64:ff9b:1::/48` and of the SIIT form `::ffff:0:0:0/96`,
  because the operator chooses where the IPv4 address sits
- an IPv4 address inside IPv6 (`::ffff:a.b.c.d`, `::a.b.c.d`, NAT64 `64:ff9b::/96`) in one of
  these ranges

`BLOCKED_RANGES` holds the ranges, and `isBlockedAddress(ip, rules?)` is the check. The default
lets a NAT64 `64:ff9b::/96` address with a public IPv4 address through, because a host on an
IPv6-only network with DNS64 reaches each IPv4-only host at such an address. A caller that never
runs behind DNS64 can refuse more:

```ts
const strict = createSafeFetch({ isBlocked: (ip) => isBlockedAddress(ip, { ipv6: 'global-unicast' }) });
```

`{ ipv6: 'global-unicast' }` (type `AddressRules`) also refuses each IPv6 address outside `2000::/3`.
That is all of NAT64, `::a.b.c.d` and the unassigned space, such as `4000::1`. An IPv4-mapped
`::ffff:a.b.c.d` is still checked as IPv4. Python: `is_blocked_address(ip, ipv6="global-unicast")`.

It resolves each host once and connects to that address, so DNS cannot change the address after
the check. It follows at most 5 redirects and checks each hop again. It drops `Authorization` and
`Cookie` when a redirect leaves the origin. It refuses schemes other than `http` and `https`.

| Option | Default | Meaning |
|---|---|---|
| `ports` | `[80, 443]` (`createSafeFetch({ ports })` sets another default) | The ports that a URL may name. Any other port gives `http.fetch.blocked`. |
| `maxBytes` | 10 MiB | The largest body. A longer `Content-Length` fails at once; a longer stream errors at the cap. |
| `timeoutMs` | `10000` | The deadline of the whole fetch: DNS, every hop and the body. It joins the `signal` of the call. |
| `connectTimeoutMs` | unset | The longest TCP connect and TLS handshake of each hop. A slower connect gives `http.fetch.timeout` with `context.connectTimeoutMs`. A value that is not a positive number gives `http.fetch.invalid`. Unset, the 10 s connect timeout of undici applies and fails with `http.fetch.failed`. |
| `allowPrivate` | `false` | `true` turns the address and the port checks off, for tests and internal calls. |

Errors: `http.fetch.blocked`, `http.fetch.dns`, `http.fetch.redirects`, `http.fetch.failed`,
`http.fetch.timeout`, `http.fetch.too_large`, `http.fetch.invalid`. The Python `safe_fetch` has
the same ranges and the keywords `ports`, `max_bytes`, `timeout_ms` and `connect_timeout_ms`.
Unset, its `connect_timeout_ms` leaves the connect bounded by `timeout_ms` only.

`checkPublicUrl(url, { ports?, timeoutMs?, lookup?, isBlocked? })` applies the same scheme,
credential, port and address rules and sends no request. Use it when a user saves a URL. It gives
the `URL`, or throws `http.fetch.blocked`, `http.fetch.dns` or `http.fetch.timeout`. A text that is no
URL is `http.fetch.blocked` too. `ports: 'any'`
turns the port rule off. DNS can change after the check, so the later request still goes through
`safeFetch`. Python: `await check_public_url(url)` with the keywords `ports`, `timeout_ms`, `lookup` and
`is_blocked`. It gives no value.

## Rate limits

`rateLimit('60/min')` counts hits per key in a fixed window. The units are `s`, `sec`, `second`,
`m`, `min`, `minute`, `h`, `hour`, `d` and `day`; `100/15m` is 100 per 15 minutes. The default key
is the route and `ctx.ip`. Every response gets `X-RateLimit-Limit`, `X-RateLimit-Remaining` and
`X-RateLimit-Reset` (the end of the window in epoch seconds). Over the limit, the response is 429
with `Retry-After`. The counters live in `RATE_STORE`, a `MemoryRateStore` by default. A store has
one method, `hit(key, windowMs, now)`, so the `cache` module can back it with `incr`.

A route option `rateLimit: '60/min'` uses the `ratelimit` module when it is installed (spec 2.29).
`buildHonoApp` then calls `RATE_POLICIES.inline(spec, route)`, so the count is in the configured
store (`redis`, `database`, `cache`) and all processes share it. Without the module, the route gets
`rateLimit(spec)` and counts in `RATE_STORE` of this process. Both send the same headers.

A route `rateLimit` that is not a rate (`isRateSpec` is false) names a policy of the `ratelimit`
module, for example `rateLimit: 'auth.sign-in'`. The `ratelimit` provider binds `RATE_POLICIES`
(`has`, `take`, `peek`, `route`, `inline`), and `buildHonoApp` takes the route middleware from it. A policy
keyed by the actor (`user`, `tenant`, `api-key`) runs right after the guards. Without
`RATE_POLICIES`, or for an unknown name, `buildHonoApp` fails with `http.rate.policy`. The `api`,
`auth` and `abuse` modules read `RATE_POLICIES` too, so `http` stays free of a `ratelimit`
dependency.

## Request metrics

With the `observe` module installed, the `http` provider binds `HTTP_METRICS` at boot to the
default `observe` METRICS driver. `buildHonoApp` then counts each response as the counter
`http.requests` with the tags `route`, `method` and `status_class` (`2xx`, `3xx`, `4xx`, `5xx`).
This is the series `http_requests_total` that the `monitoring` rule `HighHttpErrorRate` reads.
`route` is the path pattern (`/users/:id`), `/` for the locale redirect, or `unmatched`, so an id
in the URL never becomes a tag value. `observe` is an optional peer: without it, nothing is
counted. A project that binds `HTTP_METRICS` itself keeps its binding. A recorder that throws is
logged as `http.metrics.failed` and does not change the response.

When the `observe` vitals line is on, boot binds `HTTP_VITALS` to its `VITALS_SINK`, and
`buildHonoApp` also records each response in it: the status class and the time from the start of the request to
the response, read from `CLOCK`. The vitals line then shows `requests`, `err4xx`, `err5xx` and `p95`.

## Runtime entries

| Runtime | Entry | Peer address for `clientIp` |
|---|---|---|
| Node | `entries.node(hono, port, { app })` through `@hono/node-server` | the socket address |
| Node cluster | `entries.cluster(start)`: one worker per CPU of the cgroup limit | the socket address |
| Cloudflare Workers | `export default entries.workers(app)` | `CF-Connecting-IP` |
| Fastly Compute | `entries.fastly(app)` | `event.client.address` |
| AWS Lambda | `export const handler = entries.lambda(app)` through `@hono/aws-lambda` | `requestContext` source IP |
| Bunny Edge Scripting | `entries.bunny(app)` | none |

The Fastly entry is own code with the same `env` as `@fastly/hono-fastly-compute`
(`clientInfo`, `serverInfo`). That package imports `fastly:*` modules when it loads, so Node cannot
load it.

### Drain on Node

`entries.node(hono, port, { app })` gives the server to the lifecycle of the app (spec 2.11.1).
It also calls `stopOnSignals(app)`, unless `signals: false`. On SIGTERM:

1. Lame duck (`kernel.lifecycle.lameDuckMs`). The health route answers 503. Each response gets
   `Connection: close`, so a client opens its next connection to another node.
2. Drain. The server stops accepting and closes idle keep-alive connections. It waits for the
   requests in flight. At `kernel.lifecycle.drainMs`, it closes every connection and logs
   `http.drain.forced` with the count.
3. The providers shut down.

`serveNode(hono, port, opts)` gives the same server with `inFlight()`.

`opts.errorHandler` answers a request that the Node adapter refuses before Hono runs, such as a
path with a backslash (`/x\internal/x`), and an error that the Hono app throws. It gets the error
and returns the `Response` to send, so the project answers its own error body. Without it the
adapter answers an empty 400 for a refused request.

Every entry (`entries.node`, `serveNode`, `workers`, `fastly`, `lambda` and `bunny`) reads the
process role from the app that `buildHonoApp` built the Hono app from, or from `opts.app` when
given. When the app does not run `web` (config `kernel.role` is `worker`), the entry throws
`http.serve.role` before it listens. Start the server only where `app.runs('web')` is true.

### Cluster sizing

`readSizing()` reads the CPU and memory limits of the container from cgroup v2 (`cpu.max`,
`memory.max`) or cgroup v1 (`cpu.cfs_quota_us`, `memory.limit_in_bytes`) under `/sys/fs/cgroup`.
Without a limit, it uses the host. The `http` provider binds the result as `HTTP_SIZING`.

| Field | Value | Used by |
|---|---|---|
| `workers` | the CPU limit rounded down, at least 1 | `entries.cluster` |
| `heapMb` | 75% of the memory per worker | `--max-old-space-size` of each worker |
| `maxInFlight` | memory per worker / 4 MiB, from 16 to 1024; 256 without a memory limit | the `default` admission class |

`entries.cluster(start)` forks `workers` processes and restarts a worker that exits. The first
restart waits `restartDelayMs` (1000), and the wait doubles with each exit in the window, up to
`maxRestartDelayMs` (30000). A boot failure is the exit of a worker that never listened on its
port. After `maxFailures` boot failures (5) inside `failureWindowMs` (60000), the primary logs
`http.cluster.crash_loop`, stops every worker and exits with code 1. So a worker that cannot boot
(a database that is down, a bad config) fails the deploy instead of a restart loop. A worker that
exits after it listened never counts as a boot failure. It restarts after the backoff, so a
request that crashes a worker cannot stop the cluster.
It sends SIGTERM and SIGINT on to every worker, so each worker drains. A worker runs `start`. An
`--max-old-space-size` in `execArgv` wins over `heapMb`.

## Socket timeouts

`entries.node` and `serveNode` set `keepAliveTimeout` and `headersTimeout` of the Node server from
`http.server.keepAliveTimeoutMs` (65000) and `http.server.headersTimeoutMs` (66000). The Node
default of 5 s is shorter than the idle time of most proxies (an AWS ALB idles 60 s). A proxy then
reuses a socket that Node just closed, and a POST gets a 502. Keep `keepAliveTimeoutMs` above the
idle time of the proxy in front. `headersTimeoutMs` must be larger than `keepAliveTimeoutMs`.
`keepAliveTimeoutMs: 0` never closes an idle socket.

## Global Request and Response

By default `@hono/node-server` replaces `global.Request` and `global.Response` with its own
classes when the server starts. They are faster, and they lack newer methods such as
`Response.prototype.bytes`. Set the option `overrideGlobalObjects: false` of `entries.node` and
`serveNode`, or config `http.server.overrideGlobalObjects: false`, to keep the platform classes.
The option wins over the config. The default is `true`. The config is read from the `app` option.

A test reads no cgroup file of the host. `@launchwrighthq/http/testing` exports `FIXED_SIZING` (2
CPUs, 4 GiB) and `fixedSizingProvider`, which binds it after the `http` provider:

```ts
import { fixedSizingProvider } from '@launchwrighthq/http/testing';

const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {} });
```

## Admission classes

Each route belongs to one admission class (option `admission` on a group or a route). A class caps
the requests in flight per process. A request of a full class gets 503 `http.admission.full` with
`Retry-After`, before any other route middleware runs.

| Class | Cap | For |
|---|---|---|
| `health` | none | the health route only, which answers from a cache |
| `critical` | none | routes that must answer under load |
| `default` | `HTTP_SIZING.maxInFlight` | every route without `admission` |
| `bulk` | a quarter of `default`, at least 1 | exports, uploads, reports |

`http.admission.classes.<name>.maxInFlight` adds a class or replaces a cap (0 is no cap). A route
that names an unknown class fails `buildHonoApp` with `http.admission.class`. A place stays taken
until the handler ends, also after a 504 of `timeout`. `ctx.signal` aborts at the timeout, so a
handler can stop its work. The count does not include the time to stream a body.

## Health route

`GET /health` answers `{ ok, state, version, release, checks }`. `version` and `release` come
from config section `stamp`. It is 200 when the app runs and every check of
`app.health` passes, and 503 otherwise, also during the lame-duck window. `checks` maps each check
name to `true` or `false` and never shows the detail of a failure. The check results are kept for
`http.health.cacheMs` (default 1000 ms), and calls at the same time share one run, so a flood of
calls runs the checks once per window. The lifecycle state is read on each call. The route has its
own class `health`. `http.health.path` moves it, and `http.health.enabled: false` turns it off.

## Release and version

The kernel config section `stamp` holds the version, the release id, the commit and the build
time (versioning spec 2.4 and 2.6). The `http` module shows it on four surfaces.

| Surface | Behavior |
|---|---|
| `x-lw-release` | Every answer of `buildHonoApp` carries the release id: routes, health, refusals, 404 and 500. |
| CORS | `cors.exposeHeaders` defaults to `['x-lw-release']`, also for the `cors` rules of a route group. A list that you set replaces the default, so keep `x-lw-release` in it. |
| `GET /version` | Answers `{ version, release, commit, builtAt }` with `cache-control: no-store`. It needs no auth, runs in the class `health`, has no CSRF check, and origin auth never guards it. `http.version.enabled: false` turns it off, for a project with its own `/version`. |
| Start line | `entries.node` and `serveNode` log one line `app.start` with `version`, `release` and `port` when the server listens. They use `opts.app`, else the app of `buildHonoApp`. |

An app with no `stamp` section has release `dev` and version `0.0.0`.

## Request id and trace

`buildHonoApp` runs each request inside a trace of the kernel (`runWithTrace`). The trace has a
W3C `traceparent` and a request id. Each log line of the request gets `requestId` and `traceId`,
and each answer gets `x-request-id`.

| Request | Trace | Request id |
|---|---|---|
| From a peer that `http.trace.accept` trusts, with a valid `traceparent` | The same trace id, a new span | `x-request-id` of the request when it is valid, else a new UUID |
| Any other request | A new trace | A new UUID |

`http.trace.accept` is `proxy` by default: a peer in `http.trustedProxies`. `always` trusts every
peer, for an app that only a private network reaches. `never` starts a new trace for each request.
A forward route sends the `traceparent` and `x-request-id` of the request to the app process, so
a Python app behind it continues the trace. A job that the request queues and an event that it
writes carry the trace too (see the `queue` module). The guide page is
`docs/site/basics/tracing.md`.

## Tenant frame

In an app that binds the `DB` token of `db`, `buildHonoApp` runs each request in its own empty
tenant frame (`runInTenantFrame`). The tenant middleware and the session guard set the tenant of
that frame, so parallel requests never see the tenant of each other. A handler that returns a
`Response`, and a page renderer, may stream the body: the stream reads its source in the tenant and
the trace of the request. `db` is an optional peer, and an app without it opens no frame.

## HTTP client

`HTTP_CLIENT` is the shared client for calls to other services, from `createHttpClient(opts)`.
Pass `fetch: safeFetch` for a URL that a user gives. The waits read `clock` (default `systemClock`),
and the provider binds the `CLOCK` of the app.

- It retries `GET`, `HEAD`, `OPTIONS`, `TRACE`, `PUT` and `DELETE` only. A `POST` or `PATCH` is
  sent once.
- It retries after a network error or a status 408, 425, 429, 500, 502, 503 or 504.
- The wait is exponential with full jitter: a random time up to `baseDelayMs * 2^attempt`, at most
  `maxDelayMs`. A `Retry-After` header (seconds or an HTTP date) sets the wait instead.
- `deadlineMs` ends all attempts and waits together. A wait past the deadline returns the last
  response. An attempt past it throws `http.client.deadline`. `init.deadlineMs` sets it per call.
- After the last retry, a network error throws `http.client.failed` with the cause.
- An error message names the method, the origin and the path only (`safeUrl`). The user name,
  the password, the query and the fragment can hold a secret, so they never appear.

## Demo fetch

The submodule `demo` (`@launchwrighthq/http/demo`) gives the mock `fetch` of a static example
build. It runs in the browser: it has no Node import and no Hono import. The example entry passes
it to `createConsoleClient` of `console` or to `createClientFetch` of `client`.

```ts
import { demoFetch, loadFixtures } from '@launchwrighthq/http/demo';

const fixtures = loadFixtures(import.meta.glob('./fixtures/*.json', { eager: true }));
const client = createConsoleClient({ fetch: demoFetch(fixtures) });
```

A fixture is one recorded answer, `DemoFixture`: `{ method, path, query, status, headers?, body }`.
`query` has no leading `?`. The recorder writes each fixture to its own file in one folder, named
by `fixtureFileName(method, path, query)`, for example `GET__v1__console__users__q-1a2b3c4d.json`.
The name holds the method, the path segments and a hash of the sorted query (`normalizeQuery`)
with each date and date-time value masked (`maskQuery`). A browser puts the visit time in a date
range, so the name stays the same from one record to the next.
`loadFixtures(modules)` reads a record of modules in key order. A value is a fixture, an array of
fixtures, or a module whose `default` is one of the two. A bad fixture throws `http.demo.fixture`.

`demoFetch(fixtures, { baseUrl, onMiss, now })` answers each call with a `Response` of type
`application/json`:

| Request | Answer |
|---|---|
| GET or HEAD with a fixture of the same method, path and sorted query, or of a query that differs in its date values only. | The fixture, with its status and headers. |
| GET of a list path with another query. A list answer is an array of objects or an object with a `rows` array. | The rows of every recorded page of the path, filtered, sorted and paged in memory, in the shape of the first page. `q` searches the string and number fields, `sort` sorts (`-key` descends), `page`, `pageSize` and `cursor` page, and another key is an equality filter on the rows that have it. `total` and `nextCursor` come back only when the recorded answer has them. |
| GET of `<list>/<id>` or `<list>/<id>/<tail>` with no fixture, for a row of the list. | The recorded answer of the same path under another row of the list, with the same query. For `<list>/<id>`, each field of the row that the recorded row has takes the value of the row. With no such answer, a GET of `<list>/<id>` with no query answers the row of the list. |
| POST on a list path, with a recorded write. | The status of the recorded write, and its answer with the posted fields that its row has. A new row joins the list: the fields of the recorded row and of the body, a new `id`, and `createdAt` and `updatedAt` when the rows have them. It goes first in a list that is newest first by `createdAt`, else last. |
| PATCH, PUT or POST on `<list>/<id>` or `<list>/<id>/<action>`, with a recorded write. | The recorded answer with its row replaced by the changed row. The row takes the fields that the recorded write changed, then the posted fields that it has. A later GET of the list or of `<list>/<id>` shows it. |
| DELETE on `<list>/<id>`, with a recorded write. | The recorded status and body. A later GET of `<list>/<id>` answers 404. |
| A recorded write on a path that is no row of a list, such as `/settings/<key>` or `/admins/assign`, or a PUT, PATCH or DELETE on a list path. | The recorded answer with the posted fields that it has. No list changes. |
| A GET of `<list>/<id>` with no query, or a write on `<list>/<id>`, after a DELETE removed the row. | 404 `http.demo.not_found`. |
| A GET with no fixture and no list. | 404 `http.demo.no_fixture`, and a miss. |
| A write with no recorded write. | 501 `http.demo.no_recording`, whose message says that the example cannot save the change, and a miss. |

The recorded write of a request is the fixture of the same method, path and sorted query. Else it
is a write fixture of the same method whose path holds `:id` where the request names a row, as
`lw example record` writes the actions of `actions.json`. The `<id>` segment finds a row by `id`,
else by `slug`. `demoFetch` never echoes a posted body: the server adds fields that a form never
posts, such as the DNS record of a new domain, and only a recorded answer holds them.

A miss goes to `onMiss` with `{ method, path, query, reason }`, or to `console.warn` without it.
The reason is `no-fixture` for a read and `unknown-write` for a write. `baseUrl` comes off the
front of each URL before the match. `now` gives the time of a new or changed row. The writes
change a copy in memory only: a new `demoFetch`, after a reload, starts from the fixtures again.

## Config keys

Config section `http`.

| Key | Default | Meaning |
|---|---|---|
| `trustedProxies` | `[]` | Addresses, CIDR ranges or presets of trusted proxies. `clientIp` reads `X-Forwarded-For` from the right through them only. The preset `cloudflare` gives the published Cloudflare ranges (`TRUSTED_PROXY_PRESETS`). |
| `clientIpHeader.name`, `clientIpHeader.peers` | none (off) | A header that holds the client address, such as `cf-connecting-ip`, and the direct peers whose header counts. See "Behind an edge". |
| `origin.header`, `origin.secrets`, `origin.paths`, `origin.exempt` | none (off); `x-origin-auth`, required, `['/']`, `[]` | Origin auth from the edge. See "Behind an edge". |
| `forwardedHost` | `false` | `ctx.host` from `X-Forwarded-Host` of a trusted proxy or of a request with a valid origin secret. |
| `strictPath` | `false` | Refuses an ambiguous request path with 400 `http.path.ambiguous`. |
| `bodyLimit` | `1mb` | The largest request body of a route without its own `bodyLimit`. |
| `bodyLimitRefusal.status`, `bodyLimitRefusal.code`, `bodyLimitRefusal.message` | `413`, `http.body.too_large`, a message with the limit in bytes | The answer to a body over the limit. The status is 400 to 499. |
| `timeoutMs` | `30000` | The longest time for a response of a route without its own `timeout`. |
| `csrf` | `true` | The double-submit check (`__Host-lw_csrf` cookie, `x-csrf-token` header) for unsafe methods of requests with cookies. `'origin'` picks the origin check. See "CSRF modes". |
| `csrfOrigin.origins`, `csrfOrigin.sameHost`, `csrfOrigin.httpsHosts` | the CORS origins of the route, `true`, `[]` | The origin check of `csrf: 'origin'`. See "CSRF modes". |
| `cors.origins` | none | `*` or a list of origins. Without `cors` and `corsRules`, no CORS headers are sent. |
| `cors.credentials`, `cors.methods`, `cors.headers`, `cors.exposeHeaders`, `cors.maxAge` | `false`, all methods, the requested headers, `['x-lw-release']`, `600` | The other CORS answers. |
| `cors.preflightStatus`, `cors.ungranted`, `cors.grantErrors` | `204`, `refuse`, `false` | The preflight status, the answer to an `OPTIONS` with no grant, and the grant on a thrown error. See "CORS". |
| `corsRules` | `[]` | CORS rules by path prefix: `paths` and the keys of `cors`. The first match applies, and another path gets `cors`. See "CORS". |
| `storage`, `routes` | none | Moved to `storage.http`. A value fails at boot. |
| `admission.classes.<name>` | none | One admission class by name. Its key is `maxInFlight`. |
| `admission.classes.<name>.maxInFlight` | `health` and `critical` 0, `default` and `bulk` from `HTTP_SIZING` | The cap of each admission class per process. 0 is no cap. |
| `admission.retryAfterSeconds` | `1` | `Retry-After` of a 503 from a full class. |
| `server.keepAliveTimeoutMs`, `server.headersTimeoutMs` | `65000`, `66000` | The socket timeouts of the Node server. |
| `server.overrideGlobalObjects` | `true` | `false` keeps the platform `Request` and `Response` classes. See "Global Request and Response". |
| `client.retries`, `client.baseDelayMs`, `client.maxDelayMs`, `client.deadlineMs` | `3`, `200`, `5000`, `30000` | The retry rules of `HTTP_CLIENT`. |
| `health.enabled`, `health.path`, `health.cacheMs` | `true`, `/health`, `1000` | The health route and the time it keeps the check results. |
| `version.enabled` | `true` | The route `GET /version`. |
| `forward.key` | none | The HMAC key of the actor signature of forward routes, 32 characters or more. See "Forward routes". |
| `forward.targets` | `{}` | The base URL of each app process `<app>.<process>`, such as `{ "admin.serve": "http://admin:8000" }`. `forwardTargets(process.env)` reads it from `LW_HTTP_FORWARD_TARGETS`. |
| `forward.auth` | `hmac` | The forward auth driver that signs the actor of a forward route. |
| `forward.drivers.<name>` | `{}` | The config of each forward auth driver, keyed by driver name. |
| `securityHeaders.contentSecurityPolicy` | `frame-ancestors 'self'; object-src 'none'; base-uri 'self'` | The `Content-Security-Policy` header of every answer. `false` sends none. |
| `securityHeaders.strictTransportSecurity` | `max-age=31536000; includeSubDomains` | The `Strict-Transport-Security` header, sent in a deployed environment only. `false` sends none. |
| `securityHeaders.contentTypeOptions` | `nosniff` | The `X-Content-Type-Options` header. `false` sends none. |
| `securityHeaders.referrerPolicy` | `strict-origin-when-cross-origin` | The `Referrer-Policy` header. `false` sends none. |
| `securityHeaders.frameOptions` | `SAMEORIGIN` | The `X-Frame-Options` header, `DENY` or `SAMEORIGIN`. `false` sends none. |
| `trace.accept` | `proxy` | Whose `traceparent` and `x-request-id` a request continues: `proxy` (a peer in `trustedProxies`), `always` or `never`. See "Request id and trace". |

A bad key fails `app.boot()` with `BootError` that names the key, for example
`http.trustedProxies.1`.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { buildHonoApp, entries, httpProvider, routes } from '@launchwrighthq/http';

const table = routes((r) => {
  r.group({ name: 'public', locales: 'prefix', cache: 'public, max-age=60' }, (g) => {
    g.get('/status', ({ ctx }) => ({ ok: true, locale: ctx.locale }));
  });
  r.api({ version: 'v1', rateLimit: '60/min' }, (a) => {
    a.get('/users/:id', ({ input }) => ({ id: (input as { id: string }).id }));
  });
});

const app = createApp({ providers: [httpProvider], config: { http: { trustedProxies: ['10.0.0.0/8'] } } });
await app.boot();
entries.node(buildHonoApp(app, [table]), 3000, { app }); // drains on SIGTERM
```

## Python

The Python side is FastAPI glue with the same rules:

- `create_app(container)` opens a dishka REQUEST scope per request, with the `Request` in its
  context. The scope sits in `request.state.dishka_container`, so dishka's FastAPI `inject` works.
  The container must hold `HttpProvider`. `HttpError` answers with the same JSON body as TS.
  `trustedProxies` takes the same presets (`cloudflare`). `clientIpHeader` has the same rules
  (`ClientIpHeaderSettings`), and `client_ip(peer, forwarded_for, trusted, header, header_peers)`
  takes the header value and its peers. Each answer gets `x-lw-release`
  (`RELEASE_HEADER`) with the release id of the container `Stamp`. A 500 of an unhandled
  exception comes from Starlette outside the middleware and has no header.
  `create_app(container, version=True)` adds `GET /version`, which answers the stamp with
  `cache-control: no-store`. Without the option, the app serves no such route. The origin check, the
  forwarded host, `strictPath`, the CSRF modes, CORS, the body limit and `HTTP_ERROR_BODY` are TS
  only.
- `safe_fetch(url, ...)` has the same address rules, the same pinned connection (an httpcore
  network backend) and the same redirect rules. It reads the body before it returns.
- `rate_limit('60/min')` is a FastAPI dependency with the same parser, window, headers and 429 body.
- `create_app` counts each request as `http.requests`, as TS does (see below).

```python
from fastapi import Depends
from launchwright.http import HttpProvider, create_app, rate_limit
from launchwright.kernel import make_container

container = make_container([HttpProvider()], {"http": {"trustedProxies": ["10.0.0.0/8"]}})
app = create_app(container)


@app.get("/v1/ping", dependencies=[Depends(rate_limit("60/min"))])
async def ping() -> dict[str, bool]:
    return {"ok": True}
```

### Request metrics in Python

`create_app` counts each request as the counter `http.requests` (`REQUESTS_METRIC`) with the tags
of TS: `route`, `method` and `status_class`. `route` is the path pattern of the matched FastAPI
route with `{name}` written as `:name`, so both runtimes give `/users/:id`. A request that no route
matched counts `unmatched`. An exception with no answer counts `5xx`. At the first request,
`create_app` imports `launchwright.observe`. When the package is installed and the container
gives its `MetricsManager`, the counter goes to the default metrics driver. Else nothing is
counted.

A sync app, or an app without `create_app`, installs the counter itself.
`install_metrics(app, sink)` takes a function that gives the sink (`CounterSink`, any object with
`counter(name, value, tags)`) at call time:

```python
from launchwright.http import install_metrics

install_metrics(app, lambda: metrics.driver())    # metrics: the observe MetricsManager
```

The counter goes out with the next flush of the driver. A sync process flushes as the `observe`
module says.

### Behind a Node forward route

A Node forward route (spec 2.9.1) checks the session or the API key, the origin and the rate
limit, and then sends the request to a Python app. It signs the actor in two headers:

- `x-lw-actor` is base64url of the JSON `{userId, sessionId, tenantId}`. A `sessionId` or a
  `tenantId` that the actor does not have is null. `via` names the guard (`session` or
  `api-key`). An API key actor adds `scopes`, the permission leaves of the key.
- `x-lw-actor-sig` is `t=<unix seconds>,v1=<hex HMAC-SHA256>`, or `v2=<hex>` for an actor with
  `scopes`. The HMAC covers `<t>\n<METHOD>\n<path with query>\n<x-lw-actor value>`. The key is
  the UTF-8 bytes of `http.forward.key`. The path is the raw path as the request line holds it,
  not decoded. An actor with `scopes` under `v1` gets 401 `http.actor.invalid`.

`current_actor` and `require` of `launchwright.http.services.actor` read these headers in an app
from `create_app`. `ForwardGuard` reads them in a sync app, and `launchwright.http` exports it.
Both need the `rbac` extra (`launchwright-http[rbac]`). `launchwright.http` loads `ForwardGuard` on
its first read, so the package imports without the extra. `ForwardActor` and `install_errors` come
from `launchwright.http`.

| Name | What it does |
|---|---|
| `current_actor` | A dependency that gives the `ForwardActor` (`user_id`, `session_id`, `tenant_id`, `via`, `scopes`). `session_id` is None for an actor without a session, and `tenant_id` is None for an actor without a tenant. `scopes` is a tuple of leaves for an API key, else None. It compares the signature with `safe_equal` and refuses a timestamp more than 30 s from the container `Clock`. A missing, forged, malformed or old actor gets 401 `http.actor.missing`, `http.actor.signature`, `http.actor.invalid` or `http.actor.expired`. One request checks once. |
| `require(permission)` | A dependency that gives the actor when it holds the leaf. An API key whose `scopes` do not hold the leaf gets 403 `http.scope.missing`. Then `RbacReader.can` checks the leaf in the actor tenant, else 403 `rbac.forbidden`. A string that is not `area.verb` raises `rbac.permission.malformed` at import. |
| `install_errors(app)` | `HttpError` answers with its status and code. A validation failure answers 400 `http.body.invalid` with `issues`. Any other exception logs one `http.request.failed` line with the error code and type, and answers 500 `http.internal`. The log line holds no error message. |

Python settings: `http.forward.key` (`FORWARD_KEY_MIN`, 32 characters or more) and
`http.forward.targets` (`<app>.<process>` to a base URL). The key is optional, as in TS. A process
that never verifies an actor loads with no key, so the secret stays in the processes that use it.
Without a `forward` section, `current_actor` raises `http.forward.unconfigured`. With a section
and no key, each verify raises `http.forward.key`: "http.forward.key is not set; give this
process the forward key in its env slice". `install_errors` answers both with 500 and logs the
code. `sign_actor` and `verify_actor` of `launchwright.http` are the same checks without FastAPI.
Both raise `http.forward.key` for a key shorter than `FORWARD_KEY_MIN`. `sign_actor(...,
version="v2")` signs an actor with `scopes`. The tests verify the shared vector
`fixtures/golden/forward/actor-signature.json` that the TS tests sign.

```python
from typing import Annotated

from fastapi import Depends
from launchwright.http import ForwardActor, HttpProvider, create_app, install_errors
from launchwright.http.services.actor import require

app = install_errors(create_app(container))


@app.post("/api/reports/{name}")
async def export(
    name: str, actor: Annotated[ForwardActor, Depends(require("reports.export"))]
) -> dict[str, str]:
    return {"name": name, "by": actor.user_id}
```

The container holds `HttpProvider`, `RbacProvider` and `DbProvider`. Write the leaves as Python
constants with `lw rbac types --python --out <file>` (see the `rbac` README).

### A sync app behind a forward route

A sync FastAPI app, for example one on `make_sync_container`, has no dishka request scope.
`ForwardGuard` gives it sync dependencies with the answers of `current_actor` and `require`.
`require` reads the leaves with `SyncRbacReader` on the `Session` of the route, in its open
transaction, so a savepoint test fixture sees the same rows as the route.

| Member | What it does |
|---|---|
| `ForwardGuard(key, clock, *, tables=None)` | `key` is the forward key (`str` or `SecretStr`, 32 characters or more, else `http.forward.key`). `clock` is the kernel `Clock`. `tables` is the `RbacTables` of the project, default the `rbac_<key>` names. |
| `ForwardGuard.from_settings(settings, clock, *, tables=None)` | Reads `HttpSettings.forward.key`. No `forward` section raises `http.forward.unconfigured`, and no key raises `http.forward.key`. A sync app builds the guard when it starts, so it fails there. |
| `guard.actor` | A sync dependency `(request) -> ForwardActor`, with the 401 answers of `current_actor`. |
| `guard.require(permission, session)` | Checks the leaf format at once (`rbac.permission.malformed`). Gives a sync dependency on `Depends(session)`: 401 as `actor`, 403 `http.scope.missing` for an API key without the scope, and 403 `rbac.forbidden` when `SyncRbacReader(db).can` is false. |

```python
from typing import Annotated

from fastapi import Depends, FastAPI
from launchwright.http import ForwardActor, ForwardGuard, HttpSettings, install_errors

guard = ForwardGuard.from_settings(container.get(HttpSettings), clock)
app = install_errors(FastAPI())


@app.post("/api/reports/{name}")
def export(
    name: str, actor: Annotated[ForwardActor, Depends(guard.require("reports.export", get_db))]
) -> dict[str, str]:
    return {"name": name, "by": actor.user_id}
```

`get_db` is the dependency of the app that gives the `Session` of the request.

## Tests

```bash
pnpm --filter @launchwrighthq/http test
pnpm --filter @launchwrighthq/http typecheck
pnpm lw-test http
```

No test calls a live service. The `safeFetch` tests use a fake DNS lookup and an HTTP server on
`127.0.0.1` that plays the public host. The entry tests call each entry with a request object or an
event, without the real runtime.

## Links

- Reference: [http](../../docs/site/reference/modules/http.md).
- Guide: [Requests and Responses](../../docs/site/basics/requests-responses.md).
