# edge

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `edge` module splits the edge into 14 capabilities. Each capability is its own driver kind,
with drivers for Cloudflare, Fastly and Bunny. A project picks a provider per capability, so the
providers replace each other wherever two of them have the capability. The module also gives the
desired state commands `lw edge plan|apply|purge`, the client deploy commands `lw edge deploy|probe`
and the edge app, which builds for Workers,
Fastly Compute and Bunny Edge Scripting. Spec sections 1.6, 2.11.10, 2.12 and 2.19 describe it.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/edge` | `import { edgeProvider, EDGE } from '@launchwrighthq/edge'` |
| Edge app | `@launchwrighthq/edge/app` | `import { createEdgeApp } from '@launchwrighthq/edge/app'` |
| Tests | `@launchwrighthq/edge/testing` | contract suites, fake drivers, `replayMake` |

## Capabilities

A provider has a driver only where spec 2.12 says that it has the product. For the other
capabilities it registers nothing. `EdgeManager.capability(name, provider)` then throws
`edge.capability.unsupported`, and the message names the providers that have the capability.

| Capability | Cloudflare | Fastly | Bunny | Calls besides `read` and `apply` |
|---|---|---|---|---|
| `cdn` | proxied CNAME record | service domain and backend | pull zone origin and hostname | `publicUrl` |
| `signedUrl` | framework token | framework token | Token Authentication | `sign`, `verify` |
| `purge` | URL, tag, all | URL, surrogate key, all | URL, `CDN-Tag`, all | `purge` |
| `compute` | Workers | Compute | Edge Scripting | `deploy` |
| `kv` | Workers KV | KV Store | none | `get`, `put`, `delete` |
| `objectStore` | R2 buckets | Object Storage buckets | storage zones | `storageConfig` |
| `dns` | DNS records | none | Bunny DNS records | |
| `customHostnames` | Cloudflare for SaaS | TLS subscriptions | pull zone hostname and free certificate | `status` |
| `loadBalancer` | pool and monitor | director and health check | origin group | |
| `waf` | custom rules | Next-Gen WAF rules | Shield custom rules | |
| `images` | `image_resizing` setting | Image Optimizer settings | Optimizer | `url` |
| `video` | Stream | none | Stream | `upload`, `get`, `delete`, `playbackUrl` |
| `zoneConfig` | zone settings | service settings | pull zone fields | |
| `staticSite` | Pages, direct upload | none | storage zone behind the pull zone | `deploy` |

Every driver kind has `contract.mts`, a `fake` driver and a contract suite in
`ts/src/testing/contract.mts`, with the case names in `fixtures/contract/<kind>.cases.json`. The
`fake` provider has every capability.

### Desired state and the diff

Each capability turns its settings into a flat map from a resource key to a neutral value, for
example `record A www.example.com` to `{ "content": "203.0.113.10", "ttl": 300 }`. A driver reads
the provider value of each key. `diffState` gives a `create` for a missing key and an `update` for
a different value. The diff never deletes: a resource that the file does not name stays as it is.

Some writes have no API. The Fastly `images` driver throws `edge.apply.manual`, because Fastly
turns Image Optimizer on by request. The Fastly `waf` driver refuses the action `log`, because
Next-Gen WAF request rules have no log action.

## Static sites

`staticSite` hosts a folder of static files, for example the `out` folder of `client`
`prerender()` (v0.2 spec 2.8). The `cloudflare` driver is the `cloudflare-pages` driver of the spec.

```toml
# deploy/edge/production.toml
[staticSite]
provider = "cloudflare"
project = "acme-web"
domains = ["www.example.com"]
branch = "main"
```

`lw edge apply` makes the site and its domains: a Pages project (`accountId`), or a Bunny storage
zone named `project` that becomes the origin of the pull zone (`pullZoneId`, `storageRegion`).
`lw deploy static <folder> --project <name> [--provider <name>] [--include-ignored] [--no-retain]`
uploads the folder through `EdgeManager.deployStatic`. With `archive`, `deployStatic` runs chunk
retention around the upload, then the probe of `edge.assets.probe` (see Client deploys). The
result adds `retention`, `probe` and `failures`, each reason for exit 1 after the upload. With the
`cloudflare` driver, a folder that holds `<edge.retention.dir>/` and no top-level `404.html` gives
one `warn` line: Pages then answers a missing chunk with the app shell.

| Driver | Deploy |
|---|---|
| `cloudflare` | The direct upload of `wrangler pages deploy`: the upload JWT, `check-missing`, an upload of the missing files only, `upsert-hashes`, then a deployment with the manifest, `_redirects` and `_headers`. The asset key is 32 hex characters of SHA-256 over the base64 content and the extension (wrangler uses BLAKE3; Pages reads the key as a name). |
| `bunny` | Each file goes to the storage zone (`AccessKey` is the zone password, read from the API and never logged). Each `_redirects` line becomes a redirect edge rule and each `_headers` header a response header edge rule, with the description prefix `lw static`. A `lw static` rule that the new files no longer name is deleted. Then the pull zone cache is purged. A rule with status 200 (a rewrite) throws `edge.staticSite.rewrite`. Bunny serves the exact file path, so prerender with `layout: 'folder'` for a Bunny site. The rule placeholders and triggers follow the list below the table. |
| `fake` | Keeps the files of each project in `sites`. |

`deploy` returns `rules`, the redirect and header rules that it sent. The `cloudflare` and `fake`
drivers send the files (`format: 'files'`). The `bunny` driver sends edge rules (`format: 'url'`):

- Each trigger pattern names one hostname of the pull zone: `*://www.example.com/pricing`. The
  path so matches from its first segment, and `/pricing` does not match its target `/en/pricing`.
  A hostname that you add after a deploy gets the rules at the next deploy.
- A `:name` placeholder becomes a `*` in the trigger and `%{Path.N}` in the target, where N is the
  index of its segment from 0. A second trigger (`PatternMatchingType` 2, none) refuses a URL with
  more than one segment in its place, so `/blog/:slug` does not match `/blog/a/b`.
- A final `*` splat becomes a `*` in the trigger, and `:splat` becomes `%{Path.N-}` in the target.
- `edge.staticSite.placeholder` refuses, with the rule in the message, a placeholder or a `*`
  inside a segment, a splat that is not the last segment, a path with both a splat and a
  placeholder, and a target name that the source path does not hold.

`readStaticFolder(dir, { includeIgnored?, warn? })` leaves out what `wrangler pages deploy` leaves
out: a name that starts with `.` (`.git`, env files, `.DS_Store`), `node_modules`, `_worker.js`
and the top folder `functions`. A left-out file whose name looks like a secret gives one `warn`
line with its path. `includeIgnored` uploads them. An empty folder throws `edge.staticSite.empty`.

## Workers per tenant with static assets

`ComputeBundle` takes `assets` (static files behind the `ASSETS` binding), `assetsConfig`, `vars`
and `secrets` on the `cloudflare` driver. The driver opens an upload session with the manifest,
uploads the buckets that Cloudflare asks for, and puts the completion JWT and the bindings into
the script metadata. Another compute driver throws `edge.compute.assets`.

`EdgeManager.deployTenants(bundle, { provider?, tenants? })` deploys `<name>-<slug>` for each tenant
of config `edge.tenants`, with the driver options of the tenant (for example its `accountId`) and
its `vars` over the bundle vars. The API token stays the one of `edge.providers.cloudflare`. It
runs `tenantSlugs(tenants?)`, which throws `edge.tenant.unknown` before the first deploy, then
`deployTenant(bundle, slug, { provider? })` for each slug.

```toml
[edge.tenants.acme]
options = { accountId = "..." }
vars = { TENANT = "acme" }
```

`lw edge deploy --entry FILE --name NAME [--assets DIR] [--tenant SLUG | --all-tenants]` builds the
Workers bundle and deploys it. The bundle carries the stamp of the project, and the Worker gets
it as the variables `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`. A tenant variable
of the same name wins.

`--workers-dev` turns on the `workers.dev` route of each Worker and prints its URL as
`url https://<name>.<subdomain>.workers.dev`. Without the flag, the deploy leaves that route as
it is. A deploy needs `accountId` only. The compute driver asks for `zoneId` when it reads or
applies routes.

## Client deploys

A deploy removes the chunks that an open `index.html` names. `lw edge deploy --assets` and
`lw deploy static` keep the open session working in four parts.

### Asset config

`lw edge deploy --assets` sends `assetsConfig = workerAssetsConfig(edge.assets.prefix)` on the
bundle of each Worker, tenants included. Without `--assets` it sends none.

| Field | Value | Effect |
|---|---|---|
| `not_found_handling` | `'none'` | A path with no file answers 404 from the binding. |
| `run_worker_first` | `['/*', '!<prefix>*']` | Every route runs the Worker. A path under the prefix never does, so an asset costs no Worker request. |
| `html_handling` | not sent | Cloudflare default `auto-trailing-slash`: `/` serves `index.html`, `/index.html` answers `307 location: /`. |

`workerAssetsConfig(prefix = '/assets/')` throws `edge.assets.prefix` for a prefix that does not
match `ASSET_PREFIX` (a `/` at each end, one or more folders). `/` alone is refused, because
`!/*` stops the Worker on every path.

### Route shell

`createEdgeApp({ shell: { binding?, exclude?, routes? } })` adds `shellStep` after the crawler gate
and head injection, before the origin. Head injection so runs on the shell. The step reads the
Worker env from `RequestContext.env` of `http`, which `buildHonoApp` sets from Hono's `c.env`.

| Request | Step does |
|---|---|
| An edge route matched (`/robots.txt`, the image route) | Nothing. |
| A method other than GET and HEAD, or a path under `exclude` (default `['/api/']`) | Goes to the origin. |
| GET or HEAD, a dot in the last segment, not under `routes` | Fetches the path from the binding as it is. A miss gives the binding's 404. |
| Any other GET or HEAD | Fetches `new URL('/', url)` from the binding (default `ASSETS`) with the request headers and `redirect: 'manual'`. |
| The shell fetch answers 3xx, except 304 | Logs `edge.shell.redirect` at error level with `{ status, location, path }` and answers 502 with `no-store`. |
| The env has no binding of that name | Throws `edge.app.shell` with `{ binding }`; the error path of `http` answers 500. |

The step never fetches `/index.html`. With `auto-trailing-slash` the binding answers it with
`307 location: /`, and every page loops. A 304 passes through: it answers a conditional request.
`routes` names the prefixes of routes with a dot in the last segment, such as `/v/1.2`.

### Probe

`probeSite(url, { prefix?, fetch?, timeoutMs? })` sends three GET requests with `redirect: 'manual'`
and a timeout of `edge.assets.probeTimeoutMs` each (default 15000 ms). `lw edge probe [URL ...] [--prefix P] [--json]` runs it on each URL, else on
`edge.assets.probe`. It runs without the app, so it needs no provider credential. It prints one
`ok` or `FAIL` line per request. Exit 1 on a failed check, 2 on a usage error or no URL at all.

| Request | Pass | Problem |
|---|---|---|
| `<url>/` | `200 text/html` | `redirect loop risk` (with the `location`) for a 3xx, else `not the shell` |
| `<url>/lw-probe-route` | `200 text/html` | as above |
| `<url><prefix>lw-probe-missing.js` | `404` | `shell served for a missing asset` for `200 text/html`, else `missing asset not 404` |

A request that fails gives status 0 and `request failed: <message>`. A prefix without a `/` at
each end throws `edge.probe.prefix`. `lw edge deploy` and `lw deploy static` probe
`edge.assets.probe` after the deploy and exit 1 on a failure. The message names the rollback:
`wrangler rollback --name <worker>` or `POST /accounts/<id>/workers/scripts/<worker>/deployments`
for Workers, `POST /accounts/<id>/pages/projects/<project>/deployments/<id>/rollback` or the
dashboard for Pages, and a deploy of the previous build folder for another provider.

### Chunk retention

`retainAssets({ store, folder, site, now, prefix, dir, days, deploys, log? })` works on an
`ArchiveStore` (`list`, `get`, `put`, `deletePrefix`), which a `StorageDriver` of `storage`
satisfies. Keys are `<prefix>/<site>/<now>/<relpath>`. The site is the Worker name,
`<name>-<slug>` for a tenant, or the Pages project. `now` is the deploy time in ms, from `CLOCK`
(`EdgeManager.now()`), one per command run.

1. `retainAssets` reads `<folder>/<dir>`, records the files of the build, and merges. It copies
   each archived file of the window that the build lacks, newest generation first. `merged` counts
   the files.
2. The deploy uploads.
3. `finish()` runs only after the provider accepts. It archives the recorded build files under
   `<now>/`, then calls `deletePrefix('<prefix>/<site>/<gen>/')` for each generation outside the
   window. It returns `{ archived, pruned }`, and `pruned` counts deleted objects.

The window holds the generations within `days * 86400000` ms of `now` and the newest `deploys`,
this one included. R1: no `.html` or `.htm` file, no dotfile, no `node_modules` path and no key
path with an empty, `.` or `..` segment is archived or merged. A key with a non-numeric generation
is skipped and never pruned.

| Error | When |
|---|---|
| `edge.retention.dir` | `<folder>/<dir>` is missing or not a folder, or a file read or write fails. |
| `edge.retention.store` | A store call fails. The cause is attached. |
| `edge.retention.key` | The prefix is empty, or the site holds `/`. |

The deploy commands run retention through `beginRetention` of `services/client-deploy.mts`. It
merges into a temporary copy of the build folder, so the build folder stays clean, and the upload
sends the copy. For tenants, each Worker gets its own run, and every merge runs before the first
upload. Retention is on when `edge.retention.enabled` is true. With `enabled` unset, it is on when
the `storage` module is installed or `edge.retention.required` is true. The CLI passes
`archive: { env, installed, store? }`. `store` is the default storage driver only when the config
or `drivers.<env>.storage` sets `storage.default`; the implicit `local` default is no store.

| Case | `warn` line on standard error | `edge.retention.required = true` |
|---|---|---|
| `--no-retain` | `warn retention off for this run of <site>: --no-retain` | goes on |
| `enabled = false` | none | goes on |
| No `storage` module and `enabled` unset | none | the No store row applies |
| No store | `warn retention skipped: no storage driver for env <env>; run lw add storage or set drivers.<env>.storage` | `edge.retention.required`, exit 1 before upload |
| No asset folder | `warn retention skipped: no <folder>/<dir>` | exit 1 before upload |
| The merge fails | `warn retention failed: <message>`; the build folder ships as built | exit 1 before upload |
| `finish()` fails | `warn retention archive failed: <message>`; exit 0 | exit 1, the deploy is live |

A retained site prints `retained <site>: merged N, archived N, pruned N`. `--json` carries
`retention: { status: 'retained' | 'skipped' | 'failed', merged, archived, pruned, reason? }`.
`lw edge deploy --json` prints `{ deployments: [{ name, tenant?, version?, assets?, retention? }], probe }`
and writes the probe lines to standard error.

## API tokens

`lw edge tokens` manages Cloudflare API tokens with the token of `edge.providers.cloudflare`, which
needs the permission "API Tokens Write".

| Command | What it does |
|---|---|
| `lw edge tokens list` | One line per token: id, status, name, expiry. No value. |
| `lw edge tokens create NAME --permission NAME [--zone ID] [--account ID] [--expires TIME]` | A token with the named permission groups. An account group covers the account (default `accountId`), a zone group covers each zone (default `zoneId`). |
| `lw edge tokens roll ID_OR_NAME` | A new value; the old one stops working. |
| `lw edge tokens delete ID_OR_NAME` | Deletes the token. |

`create` and `roll` write the value as the only line of standard output, and every message to
standard error, so the value goes straight into the secret store:
`lw edge tokens roll deploy | lw env set CLOUDFLARE_API_TOKEN -`.

## Signed URLs

Cloudflare and Fastly have no signed URL product, so the signer and the edge app share framework
code (`services/signed-url.mts`):

```
lw_sig = base64url( HMAC-SHA256( signingKey, pathname + "\n" + lw_exp ) )
```

`lw_exp` is the end of validity in Unix seconds. The token covers the path and the expiry. The check
compares with `safeEqual` of the kernel and uses WebCrypto, so it runs on every edge runtime.

The signer, the check and the edge app use `canonicalPath(pathname)`. It decodes an escape of an
unreserved character (`%70` gives `p`) and writes the hex digits of other escapes in uppercase. It
refuses a path with `%2F`, `%5C` or `%2E`, a `.` or `..` segment, an empty segment (`//`), a
backslash, a `;`, NUL or another control character. The edge app answers such a path with 400.

Bunny checks its own Token Authentication. The driver signs the documented advanced form
`"HS256-" + base64url(HMAC-SHA256(securityKey, path + expires + sorted parameters))`. `verify`
accepts the older form `base64url(SHA-256(securityKey + path + expires + parameters))` only when
`signedUrl.acceptLegacy` is true. Bunny still accepts the older form.
`verify` refuses an expiry more than `signedUrl.maxTtlSeconds` after now.

`sign(url, { expiresAt, scope: 'directory' })` gives a Bunny directory token. It covers every file
in the folder of the URL, so an HLS player reaches each segment that a manifest names by a
relative path. The token covers the folder, the expiry and `token_path=<folder>` (the raw value),
and it rides the path, because a relative URL drops the query:
`https://cdn/bcdn_token=<token>&expires=<e>&token_path=%2Fv%2F1%2F/v/1/index.m3u8`. `verify` reads
this form. A URL with a query throws `edge.signedUrl.query`. The Cloudflare, Fastly and fake
drivers sign one file only and throw `edge.signedUrl.scope`.

## Config keys

Config section `edge`.

| Key | Default | Meaning |
|---|---|---|
| `providers.<provider>` | `{}` | The keys that every driver of a provider shares. |
| `capabilities.<capability>` | none | The provider that the app uses at run time: `"cloudflare"`, or a table `{ provider = "cloudflare", namespaceId = "..." }` with keys for that capability only. |
| `dir` | `deploy/edge` | The folder of the desired state files. |
| `tenants.<slug>` | `{}` | The Worker of a tenant for `lw edge deploy --tenant`: `options` (driver ids, as stack options) and `vars`. |
| `assets.prefix` | `/assets/` | The URL prefix of the hashed assets: no Worker runs under it, and the probe asks for a missing file there. A `/` at each end. |
| `assets.probe` | `[]` | The base URLs that `lw edge probe` checks, and that the deploy commands probe after a deploy. |
| `assets.probeTimeoutMs` | `15000` | The time limit of one probe request. |
| `retention.enabled` | unset | Chunk retention. Unset: on when the `storage` module is installed or `retention.required` is true. |
| `retention.required` | `false` | `true`: a skipped or failed merge stops the deploy before the upload, and a failed archive exits 1. |
| `retention.prefix` | `chunk-archive` | The key prefix of the chunk archive in the object store. A relative path. |
| `retention.dir` | `assets` | The asset folder inside the deploy folder. A relative path. |
| `retention.days` | `14` | The archive keeps each generation of this many days. |
| `retention.deploys` | `10` | The archive keeps at least this many generations. |

Boot builds the driver of every capability in `capabilities`. A missing key fails `app.boot()` with
`BootError` that names it, for example `edge.providers.cloudflare.zoneId`. A provider without the
capability fails boot with the key `edge.capabilities.<capability>`.

| Provider | Every driver | Per capability |
|---|---|---|
| `cloudflare` | `apiToken`, `apiBase` (optional) | `zoneId`: cdn, purge, compute routes, dns, customHostnames, waf, images, zoneConfig. `accountId`: compute, kv, objectStore, loadBalancer, video. `namespaceId`: kv values. `signingKey` (32 characters or more): signedUrl. `streamHost` (default `videodelivery.net`): video. |
| `fastly` | `apiToken`, `apiBase` (optional) | `serviceId`: cdn, purge, compute, loadBalancer, images, zoneConfig. `storeId`: kv values. `workspaceId`: waf. `signingKey`: signedUrl. `objectStorageAccessKeyId`, `objectStorageSecretAccessKey`, `objectStorageRegion`: objectStore. `certificateAuthority` (default `certainly`): customHostnames. |
| `bunny` | `apiKey` (not for video), `apiBase` (optional) | `pullZoneId`: cdn, signedUrl, purge, customHostnames, images, zoneConfig, staticSite. `storageRegion`: staticSite (a new storage zone). `securityKey`: signedUrl. `dnsZoneId`: dns. `loadBalancerId`: loadBalancer. `shieldZoneId`: waf. `storageRegion` (default `DE`): objectStore. `videoLibraryId`, `videoApiKey`, `videoCdnHost`: video. `signedUrl.acceptLegacy` (default `false`), `signedUrl.maxTtlSeconds` (default `604800`, 7 days): signedUrl verify. |

Keep secrets in the env file of the project. A desired state file holds ids only.

## Desired state files and commands

`deploy/edge/<stack>.toml` holds one table per capability: `provider`, the settings of the
capability and optional `options` (driver keys for this stack, such as a zone id).

`options` may set only the keys of `builtinOptionKeys()` for the provider. Any other key throws
`edge.options.forbidden`, which names the key. Credentials and endpoints (`apiBase`, `videoBase`)
come only from config section `edge`. A provider that `extend` adds takes the keys of its fourth
argument.

| Provider | Keys that `options` may set |
|---|---|
| `cloudflare` | `zoneId`, `accountId`, `namespaceId` |
| `fastly` | `serviceId`, `storeId`, `workspaceId`, `objectStorageRegion`, `certificateAuthority` |
| `bunny` | `pullZoneId`, `dnsZoneId`, `loadBalancerId`, `shieldZoneId`, `videoLibraryId`, `storageRegion` |

```toml
# deploy/edge/production.toml
[cdn]
provider = "bunny"
host = "media.example.com"
origin = "origin.example.com"
options = { pullZoneId = 123456 }

[dns]
provider = "cloudflare"
records = [ { type = "A", name = "www.example.com", content = "203.0.113.10" } ]

[purge]
provider = "cloudflare"
```

| Command | What it does |
|---|---|
| `lw edge plan [--stack NAME] [--dir DIR]` | Prints the diff of each capability against its provider. Exit 1 when a capability names a provider without it (the line names the providers that have it) or a read fails. |
| `lw edge apply [--stack NAME] [--dir DIR]` | Writes the diff. It refuses the stack before any read or write when one capability names a provider without it. With more than one stack, `--stack` is required. |
| `lw edge purge (--url URL \| --tag TAG \| --all) [--stack NAME] [--provider NAME]` | Purges through `--provider`, the `[purge]` table of the stack, or `edge.capabilities.purge`. |
| `lw edge build --target workers\|fastly\|bunny --entry FILE [--out FILE] [--minify]` | Bundles the edge app (default `dist/edge/<target>.mjs`). |
| `lw edge deploy --entry FILE --name NAME [--assets DIR] [--tenant SLUG \| --all-tenants] [--provider NAME] [--no-retain] [--json]` | Builds the Workers bundle and deploys it, with static assets and the cron triggers of the app, once or once per tenant. With `--assets`: the asset config and chunk retention. Then the probe of `edge.assets.probe`. Exit 1 when the probe fails or a required archive fails (see Client deploys). |
| `lw edge probe [URL ...] [--prefix P] [--json]` | Checks the shell and the asset 404 of each URL, else of `edge.assets.probe`. Exit 1 on a failed check. |
| `lw edge tokens list\|create\|roll\|delete` | Manages Cloudflare API tokens (see API tokens). |

```
plan production (deploy/edge/production.toml)
  cdn via bunny: 1 change
    + host media.example.com: {"origin":"origin.example.com"}
  kv via bunny: NOT SUPPORTED. Provider "bunny" does not support the edge capability "kv". Providers that support kv: cloudflare, fastly.
  summary: 1 to change, 1 not supported, 0 failed
```

## The edge app

`createEdgeApp(options)` gives a Hono app from the route groups of `@launchwrighthq/http`. It runs
these steps on each request:

0. With `signedUrls`: the canonical path (`canonicalPath`), else 400. The later steps and the origin
   get the canonical path.
1. Locale 301: a locale segment in the wrong case (`/RU/x`), a legacy or full-tag segment (`/zh/x`,
   `/ru-ru/x`) or a trailing slash after a locale segment goes to the canonical path. The rule is the
   standalone file of `lw i18n segments`.
2. The signed URL check on `signedUrls.prefixes`: 403 without a valid token.
3. The crawler gate: a request with a crawler User-Agent goes to `crawler.gate`. An answer stops
   the request there.
4. `/robots.txt` per tenant host, the image route `<prefix>w<width>/<key>`, else with `shell` the
   route shell from the assets binding (see Client deploys), else the origin.
5. `<head>` injection into an HTML answer: `<html lang dir>`, canonical, one hreflang link per
   locale, x-default, and the title, description and robots of `head.pages` from the build.
   `headManifest` of the `seo` module writes `head.pages` from the i18n catalogs.

Two options set the headers that the edge owns:

| Option | What it does |
|---|---|
| `originHeaders.secret` | `{ header?, value }`: the shared secret that `originAuth` of `http` checks (default header `x-origin-auth`). `value` can be a function that reads it at run time. |
| `originHeaders.geo` | `true` reads `request.cf` of Workers, a function reads another runtime. The origin gets `x-lw-geo-country`, `-city`, `-region`, `-lat`, `-lon` and `-timezone` (text percent-encoded). Point `auth.edge` at these names. |
| `responseHeaders` | `nosniff` and `strict-origin-when-cross-origin` when the answer has none, `csp` (or report-only with `cspReportOnly`) with `frameAncestors` when the answer has no policy, `cookieDomain` for the `Domain` of each `Set-Cookie` (a `__Host-` cookie stays as it is). The option `responseHeaders.release` is removed: `createEdgeApp` throws `edge.app.release`. |

A client copy of an edge-owned header (each geo header, the secret header) is removed before the
edge sets its own, so a caller cannot forge one.

Every answer of the edge app carries `x-lw-release` with the release id of its own stamp, an
origin answer too (versioning spec 2.7). An edge runtime has no process environment, so
`lw edge build` and `lw edge deploy` write config section `stamp` into the bundle: a first module
puts it in the global slot `Symbol.for(EDGE_STAMP_KEY)` before the app module runs, and
`edgeStamp()` reads it. An app outside a built bundle gets the dev stamp (release `dev`).
`buildEdgeApp({ stamp })` does the same for a build from code. Without the option `logger`, the
app logs JSON lines to `console.log` with `release` of the stamp on each line.

```ts
// edge/app.mts
import { createEdgeApp } from '@launchwrighthq/edge/app';
import * as segments from './i18n.segments.mjs'; // lw i18n segments --out edge/i18n.segments.mjs

export default createEdgeApp({
  origin: 'https://origin.example.com',
  segments,
  head: { origin: 'https://example.com', pages: { '/pricing': { 'en-US': { title: 'Pricing' } } } },
  crawler: { gate: ({ url }) => (url.pathname.includes('/articles/') ? fetch(`https://origin.example.com${url.pathname}`) : undefined) },
  robots: { hosts: { 'admin.example.com': 'none' }, default: { disallow: ['/api/'] } },
  signedUrls: { key: () => SIGNING_KEY, prefixes: ['/media/'] },
  images: { widths: [320, 640, 1280], source: 'https://media.example.com', mode: 'cloudflare' },
});
```

```bash
lw edge build --target workers --entry edge/app.mts   # export default entries.workers(app)
lw edge build --target fastly --entry edge/app.mts    # entries.fastly(app), input of js-compute-runtime
lw edge build --target bunny --entry edge/app.mts     # entries.bunny(app)
```

The bundle is one ES module with no imports. The edge runtimes have no Node built-ins, so the build
replaces each Node-only import of the framework with a shim, such as the `node:fs` reads of the
stamp loader of `kernel`. An import of a built-in without the `node:` prefix gets the same shim, unless
an installed npm package has that name. A shim that runs throws `edge.runtime.unavailable`. The image route uses the `cf.image` fetch option on Workers
(`mode: 'cloudflare'`) and the query `?width=W&quality=Q` on Fastly and Bunny (`mode: 'query'`).

### Cron and mail handlers

The app of `createEdgeApp` has two more setters for a Cloudflare Worker. Each one runs once per
app and returns the app:

- `.scheduled(handler, { crons })`: the cron trigger. `crons` holds 5-field cron expressions in
  UTC, at least one. `handler(event, env, ctx)` gets `event.cron` and `event.scheduledTime` (ms).
  A bad expression throws `edge.app.cron`.
- `.email(handler)`: the Email Routing handler. `handler(message, env, ctx)` gets `from`, `to`,
  `headers`, the raw message as a stream (`raw`, `rawSize`) and `setReject(reason)`. A reject is a
  permanent SMTP error, so the sender gets a bounce.

`env` holds the vars, the secrets and the bindings of the script. `workersEntry(app)` of
`@launchwrighthq/edge/app` gives the default export of a Worker: `fetch`, and `scheduled` and
`email` when the app has them. `workerTriggers(app)` gives `{ crons, email }`.

```ts
// edge/app.mts
import { createEdgeApp } from '@launchwrighthq/edge/app';

export default createEdgeApp({ origin: 'https://origin.example.com' })
  .scheduled(async (event, env) => {
    await fetch(`https://podcasts.example.com/health?at=${event.scheduledTime}`);
  }, { crons: ['*/5 * * * *'] })
  .email(async (message) => {
    if (!message.from.endsWith('@podcasts.example.com')) message.setReject('Unknown sender');
  });
```

The build reads the handlers of an app whose bundle calls `.scheduled(` or `.email(`: it loads
that app module once in Node. A module with such a call that fails to load there throws
`edge.build.triggers`. An app with no such call builds with no triggers, and the build does not
load it. A handler set through a bracket or an alias, such as `app['scheduled'](...)`, is not
found, so its crons are not set. Only the `workers` target runs the handlers: a `fastly` or
`bunny` build of an app with one throws `edge.build.handlers`. `lw edge build` prints one
`cron <expression>` line per cron and an `email handler` line, and `EdgeBuildResult.triggers`
holds them.

`lw edge deploy` sends the crons of the app with the bundle. The Cloudflare compute driver uploads
the script, then sets its cron triggers (`PUT .../workers/scripts/<name>/schedules`). An empty list
removes every trigger; no `crons` leaves them as they are. Cloudflare sets a cron trigger only on
an account with a `workers.dev` subdomain, and refuses it otherwise with 403, code 10063. So a
bundle with crons, or with `workersDev: true`, first reads `GET /accounts/{id}/workers/subdomain`.
A 404 throws `edge.compute.subdomain` before any write, with the fix: create the subdomain in the
Cloudflare dashboard or with `PUT /accounts/{id}/workers/subdomain`. `ComputeBundle.kvNamespaces` maps a
binding name to a namespace title, and the deploy makes a namespace that the account lacks. The
other compute drivers refuse `crons` and `kvNamespaces` with `edge.compute.assets`. The deploy
does not make an Email Routing rule: route the address to the Worker in Cloudflare.
`lw ops status edge deploy` of the `ops` module uses both handlers.

## Example

```ts
import { createApp } from '@launchwrighthq/kernel';
import { EDGE, edgeProvider } from '@launchwrighthq/edge';

const app = createApp({
  providers: [edgeProvider],
  config: {
    edge: {
      providers: { cloudflare: { apiToken: env.CLOUDFLARE_API_TOKEN, zoneId: env.CLOUDFLARE_ZONE_ID } },
      capabilities: { purge: 'cloudflare' },
    },
  },
});
await app.boot();

await app.get(EDGE).capability('purge').purge({ tags: ['article-42'] });
app.get(EDGE).capability('kv', 'bunny'); // throws edge.capability.unsupported: ... Providers that support kv: cloudflare, fastly.
```

## Tests

```bash
pnpm lw-test edge
pnpm --filter @launchwrighthq/edge typecheck
```

No test outside `ts/tests/live/` calls a provider or needs a credential. `ts/tests/contract/<kind>.test.mts` runs the suite
of a kind on the fake driver and on each real driver, against recorded exchanges in
`fixtures/replay/<provider>/<capability>.json`. `replayMake`
matches each call to the next recorded request by method, URL, the named headers and the body, and
fails on an extra or an unused exchange. Each fixture names the documentation that its shapes come
from. The build tests bundle `ts/tests/support/app/edge-app.mts` for each target, import the bundle,
and send requests through the entry of the target. esbuild starts its own binary from
`node_modules`, so the build tests are `integration` tests.

The `staticSite` fixtures `fixtures/replay/cloudflare/staticSite.json` and
`fixtures/replay/bunny/staticSite.json` have documentation shapes. They are written by hand from
the API reference and are not recorded provider traffic. A live test of each driver records them
again from a real account:

| Driver | Command | Keys in `.env.live` |
|---|---|---|
| `cloudflare` | `pnpm lw-test --live cloudflare --record modules/edge/ts/tests/live/drivers/staticSite/cloudflare.test.mts` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| `bunny` | `pnpm lw-test --live bunny --record modules/edge/ts/tests/live/drivers/staticSite/bunny.test.mts` | `BUNNY_API_KEY`, `BUNNY_STATIC_PULL_ZONE_ID` |

Each live test runs every case of the `staticSite` contract suite on the real driver. With
`--record` it writes the replay fixture: secret keys redacted, the live account id or pull zone id
replaced with the fixture config, the zone password and the upload JWT replaced with test values,
and only the response fields that the drivers read. The cases make the project `lw-site` with the
domain `www.example.test`, so use an account and a pull zone for this test only. Without
`--record` the test writes nothing. After a new Bunny recording, check the two `staticSite` cases
of `tests/unit/services/bunny-drivers.test.mts`: they read the exchanges of the deploy case.

No live run has checked these response shapes yet. They come from the documentation only: the
Fastly KV list and Next-Gen WAF bodies, the form encoding of Fastly version writes, the Fastly
Compute package field, the Bunny Shield variable values, and the Bunny Stream fetch answer (the driver finds the new video by its title when the answer has no id).

## Links

- Reference: [edge](../../docs/site/reference/modules/edge.md).
- Guide: [Edge](../../docs/site/operations/edge.md).
