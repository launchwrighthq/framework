---
title: Edge
sources:
  - modules/edge/README.md
  - modules/edge/ts/src/config.mts
  - modules/edge/ts/src/provider.mts
  - modules/edge/ts/src/tokens.mts
  - modules/edge/ts/src/commands/edge.command.mts
  - modules/edge/ts/src/services/manager.mts
  - modules/edge/ts/src/services/plan.mts
  - modules/edge/ts/src/services/desired.mts
  - modules/edge/ts/src/services/state.mts
  - modules/edge/ts/src/services/capabilities.mts
  - modules/edge/ts/src/services/signed-url.mts
  - modules/edge/ts/src/services/static-folder.mts
  - modules/edge/ts/src/services/asset-config.mts
  - modules/edge/ts/src/services/probe.mts
  - modules/edge/ts/src/services/retention.mts
  - modules/edge/ts/src/services/client-deploy.mts
  - modules/edge/ts/src/app/services/edge-app.mts
  - modules/edge/ts/src/app/services/worker-handlers.mts
  - modules/edge/ts/src/app/services/shell.mts
  - modules/edge/ts/src/drivers/cdn/contract.mts
  - modules/edge/ts/src/drivers/dns/contract.mts
  - modules/edge/ts/src/drivers/purge/contract.mts
  - modules/edge/ts/src/drivers/compute/contract.mts
  - modules/edge/ts/src/drivers/staticSite/contract.mts
  - modules/edge/ts/src/drivers/signedUrl/contract.mts
  - modules/edge/ts/src/drivers/signedUrl/fake.mts
  - modules/edge/ts/src/testing/index.mts
  - modules/deploy/ts/src/commands/deploy.command.mts
synced:
  commit: 579a12401
  hash: sha256:7e67ee00d04a14c82d887a30357444c0e8415325009d4448397dd6ac4636d059
---

# Edge

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Choosing Providers](#choosing-providers)
  - [Capabilities](#capabilities)
  - [Giving Credentials](#giving-credentials)
- [Describing the Edge](#describing-the-edge)
  - [Planning and Applying](#planning-and-applying)
  - [Unsupported Capabilities](#unsupported-capabilities)
- [Purging the Cache](#purging-the-cache)
- [Signing URLs](#signing-urls)
- [Hosting Static Sites](#hosting-static-sites)
- [Running the Edge App](#running-the-edge-app)
  - [Serving the Client Shell](#serving-the-client-shell)
  - [Server-Rendered Documents](#server-rendered-documents)
  - [Building for a Compute Target](#building-for-a-compute-target)
  - [Deploying Workers per Tenant](#deploying-workers-per-tenant)
  - [Cron and Mail Handlers](#cron-and-mail-handlers)
- [Deploying a Client](#deploying-a-client)
  - [The Asset Config](#the-asset-config)
  - [Probing a Deploy](#probing-a-deploy)
  - [Keeping Old Chunks](#keeping-old-chunks)
  - [Skips and Failures](#skips-and-failures)
- [Managing API Tokens](#managing-api-tokens)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `edge` module manages what sits between your users and your servers: the CDN, DNS, cache
purges, signed URLs, edge compute and more. It splits the edge into capabilities. Each capability
is its own driver kind, with drivers for Cloudflare, Fastly and Bunny. You pick a provider per
capability, so one project can serve media from Bunny and keep DNS at Cloudflare. This page puts
the media of the `podcasts` project on a CDN, signs the episode URLs and purges the cache when an
episode changes.

## Adding the Module {#adding-the-module}

The module needs `kernel`, `http` and `i18n`. Add it to the `podcasts` project:

```bash
lw add edge
```

`lw add` merges the env keys of the module into `env.toml` and `.env.example`. These are
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`, `BUNNY_API_KEY`, `FASTLY_API_TOKEN` and the two
`FASTLY_OBJECT_STORAGE_*` keys. `podcasts` uses Bunny for media and Cloudflare for DNS, so keep
`BUNNY_API_KEY`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID`, and remove the Fastly keys.
The Bunny security key of the next section has no key in the module, so add `BUNNY_SECURITY_KEY` to `env.toml` yourself.
[Environment](../getting-started/environment.md#removing-unused-keys) shows the steps.

## Choosing Providers {#choosing-providers}

The config section `edge` has two jobs. `providers` holds the keys that every driver of a provider
shares, such as the API token and the zone id. `capabilities` picks the provider that the running
app uses for a capability:

```ts
modules: {
  // ...
  edge: {
    providers: {
      cloudflare: {
        apiToken: process.env['CLOUDFLARE_API_TOKEN'] ?? '',
        zoneId: process.env['CLOUDFLARE_ZONE_ID'] ?? '',
      },
      bunny: {
        apiKey: process.env['BUNNY_API_KEY'] ?? '',
        pullZoneId: 123456,
        securityKey: process.env['BUNNY_SECURITY_KEY'] ?? '',
      },
    },
    capabilities: { purge: 'bunny', signedUrl: 'bunny' },
  },
},
```

Boot builds the driver of every capability in `capabilities`. A missing key fails `app.boot()`
with a `BootError` that names it, for example `edge.providers.bunny.pullZoneId`. A provider that
lacks the capability fails the boot with the key `edge.capabilities.<capability>`.

### Capabilities {#capabilities}

The module has 14 capabilities. A provider has a driver only where it has the product. The
table shows what each driver manages and the calls that it adds to `read` and `apply`:

| Capability | Cloudflare | Fastly | Bunny | Extra calls |
|---|---|---|---|---|
| `cdn` | proxied CNAME record | service domain and backend | pull zone origin and hostname | `publicUrl` |
| `signedUrl` | framework token | framework token | Token Authentication | `sign`, `verify` |
| `purge` | URL, tag, all | URL, surrogate key, all | URL, `CDN-Tag`, all | `purge` |
| `compute` | Workers | Compute | Edge Scripting | `deploy` |
| `kv` | Workers KV | KV Store | none | `get`, `put`, `delete` |
| `objectStore` | R2 buckets | Object Storage buckets | storage zones | `storageConfig` |
| `dns` | DNS records | none | Bunny DNS records | none |
| `customHostnames` | Cloudflare for SaaS | TLS subscriptions | pull zone hostname and free certificate | `status` |
| `loadBalancer` | pool and monitor | director and health check | origin group | none |
| `waf` | custom rules | Next-Gen WAF rules | Shield custom rules | none |
| `images` | `image_resizing` setting | Image Optimizer settings | Optimizer | `url` |
| `video` | Stream | none | Stream | `upload`, `get`, `delete`, `playbackUrl` |
| `zoneConfig` | zone settings | service settings | pull zone fields | none |
| `staticSite` | Pages, direct upload | none | storage zone behind the pull zone | `deploy` |

The `fake` provider has every capability. `SUPPORT` and `supportNote` of
`@launchwrighthq/edge` hold the same table in code.

### Giving Credentials {#giving-credentials}

Every driver reads the keys of its provider. Some keys belong to one capability only:

| Provider | Every driver | Per capability |
|---|---|---|
| `cloudflare` | `apiToken`, `apiBase` (optional) | `zoneId`, `accountId`, `namespaceId`, `signingKey` (32 characters or more), `streamHost` |
| `fastly` | `apiToken`, `apiBase` (optional) | `serviceId`, `storeId`, `workspaceId`, `signingKey`, the `objectStorage*` keys, `certificateAuthority` |
| `bunny` | `apiKey` (not for video), `apiBase` (optional) | `pullZoneId`, `securityKey`, `dnsZoneId`, `loadBalancerId`, `shieldZoneId`, `storageRegion`, the `video*` keys |

The [module reference](../reference/modules/edge.md) lists the capabilities that each key
serves. A capability table can also hold keys for that capability: `kv = { provider = "cloudflare",
namespaceId = "..." }`. Keep secrets in the env file of the project.

## Describing the Edge {#describing-the-edge}

A file `deploy/edge/<stack>.toml` holds one table per capability: its `provider`, the settings of
the capability and optional `options`. The file holds ids only, never a secret. The folder comes
from the config key `dir`. The `podcasts` production stack serves `media.podcasts.example.com`
from Bunny and points `www.podcasts.example.com` at the web server:

```toml
# deploy/edge/production.toml
[cdn]
provider = "bunny"
host = "media.podcasts.example.com"
origin = "origin.podcasts.example.com"

[purge]
provider = "bunny"

[dns]
provider = "cloudflare"
records = [ { type = "A", name = "www.podcasts.example.com", content = "203.0.113.10" } ]
```

Each capability turns its settings into a flat map from a resource key to a neutral value. A
record becomes `record A www.podcasts.example.com` with the value
`{"content":"203.0.113.10","ttl":300}`. The driver reads the provider value of each key, and the
module diffs the two maps.

`options` can set the ids of the provider for one stack, for example
`options = { pullZoneId = 654321 }`. A key outside the list below throws
`edge.options.forbidden` and names the key. Credentials and endpoints come from the config only.

| Provider | Keys that `options` may set |
|---|---|
| `cloudflare` | `zoneId`, `accountId`, `namespaceId` |
| `fastly` | `serviceId`, `storeId`, `workspaceId`, `objectStorageRegion`, `certificateAuthority` |
| `bunny` | `pullZoneId`, `dnsZoneId`, `loadBalancerId`, `shieldZoneId`, `videoLibraryId`, `storageRegion` |

### Planning and Applying {#planning-and-applying}

`lw edge plan` prints the diff of each capability against its provider and changes nothing.
`lw edge apply` writes the diff:

```bash
lw edge plan --stack production
lw edge apply --stack production
```

Each line of the plan names the capability and the provider. A new key shows `+`, and a changed
value shows `~` with the old and the new value. The capabilities appear in the order of the table
above, so a plan reads the same each time. For the stack of `podcasts` it reads:

```text
plan production (deploy/edge/production.toml)
  cdn via bunny: 1 change
    + host media.podcasts.example.com: {"origin":"origin.podcasts.example.com"}
  purge via bunny: no change
  dns via cloudflare: 1 change
    + record A www.podcasts.example.com: {"content":"203.0.113.10","ttl":300}
  summary: 2 to change, 0 not supported, 0 failed
```

The diff never deletes. A resource that the file does not name stays as it is. With more than one
file in the folder, `apply` needs `--stack`. `--dir` reads another folder.

Some writes have no API. The Fastly `images` driver throws `edge.apply.manual`, because Fastly
turns Image Optimizer on by request. The Fastly `waf` driver refuses the action `log`.

### Unsupported Capabilities {#unsupported-capabilities}

Say the `podcasts` team moves its key-value store into the stack and names Bunny, which has no
`kv` driver. `lw edge plan` reports the line and exits 1. It also names the providers that have the
capability:

```text
  kv via bunny: NOT SUPPORTED. Provider "bunny" does not support the edge capability "kv". Providers that support kv: cloudflare, fastly.
```

`lw edge apply` refuses the whole stack with `edge.apply.unsupported` before it reads or writes
anything. In code, `EdgeManager.capability('kv', 'bunny')` throws `edge.capability.unsupported` with
the same message.

## Purging the Cache {#purging-the-cache}

A purge removes cached objects. It takes a list of URLs, a list of cache tags or everything. In
code, get the driver of the configured provider:

```ts
import { EDGE } from '@launchwrighthq/edge';

await app.get(EDGE).capability('purge').purge({ tags: ['episode-42'] });
await app.get(EDGE).capability('purge').purge({ urls: ['https://media.podcasts.example.com/audio/ep42.mp3'] });
await app.get(EDGE).capability('purge').purge({ all: true });
```

On the command line, `lw edge purge` takes one target kind per run:

```bash
lw edge purge --url https://media.podcasts.example.com/audio/ep42.mp3
lw edge purge --tag episode-42
lw edge purge --all
```

The command purges through `--provider`, the `[purge]` table of the stack that `--stack` names, or
`edge.capabilities.purge`. A tag is a surrogate key on Fastly and a `CDN-Tag` on Bunny.

## Signing URLs {#signing-urls}

A signed URL carries a token and an end of validity. The edge refuses a request without a valid
token. `podcasts` signs the URL of each audio file for one hour:

```ts
const signer = app.get(EDGE).capability('signedUrl');
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const url = await signer.sign('https://media.podcasts.example.com/audio/ep42.mp3', { expiresAt });
const valid = await signer.verify(url);
```

`sign` needs an absolute URL without a token. `verify` takes an optional `now` in Unix seconds.

Cloudflare and Fastly have no signed URL product, so the signer and the edge app share framework
code. The token is `lw_sig`, the base64url HMAC-SHA256 of the canonical path, a newline and `lw_exp`
(the end of validity in Unix seconds). The URL gets the two query parameters `lw_exp` and `lw_sig`.
The signing key needs 32 characters or more. The check compares with `safeEqual` and uses
WebCrypto, so it runs on every edge runtime.

`canonicalPath(pathname)` gives the one form of a path that the signer, the check and the edge app
use. It refuses a path with `%2F`, `%5C` or `%2E`, a `.` or `..` segment, an empty segment, a
backslash, a `;` or a control character. The edge app answers such a path with 400.

Bunny checks its own Token Authentication. Its driver signs the `HS256-` form with the security
key. `verify` accepts the older SHA-256 form only when `edge.providers.bunny.signedUrl.acceptLegacy` is `true`, and it
refuses an expiry later than `edge.providers.bunny.signedUrl.maxTtlSeconds` after now (default
604800 seconds, 7 days).

An HLS player reads each segment by a relative path, and a relative URL drops the query. For this
case the Bunny driver signs a directory:

```ts
const playlist = await signer.sign('https://media.podcasts.example.com/v/1/index.m3u8', { expiresAt, scope: 'directory' });
```

The token covers every file in the folder and rides the path. The other drivers throw
`edge.signedUrl.scope` for `scope: 'directory'`. A URL with a query throws `edge.signedUrl.query`
on a directory token.

## Hosting Static Sites {#hosting-static-sites}

The `staticSite` capability hosts a folder of static files, for example the output of a
prerender. Name the project and its domains in the stack:

```toml
# deploy/edge/production.toml
[staticSite]
provider = "cloudflare"
project = "podcasts-web"
domains = ["www.podcasts.example.com"]
branch = "main"
```

`lw edge apply` makes the Pages project and its domains. Then upload the folder:

```bash
lw deploy static out --project podcasts-web --provider cloudflare
```

The upload leaves out what `wrangler pages deploy` leaves out: a name that starts with `.`,
`node_modules`, `_worker.js` and the top folder `functions`. A left-out file whose name looks like
a secret gives one warning with its path. `--include-ignored` uploads them. An empty folder throws
`edge.staticSite.empty`.

A `_redirects` file and a `_headers` file in the folder work on both drivers. Cloudflare reads them
itself. The Bunny driver turns each line into an edge rule, and a rewrite with status 200 throws
`edge.staticSite.rewrite`. Bunny serves the exact file path, so prerender with `layout: 'folder'`
for a Bunny site.

`lw deploy static` keeps the chunks of earlier deploys in the folder and probes the site after the
upload, as `lw edge deploy` does. [Deploying a Client](#deploying-a-client) explains both. The
retention lines and the probe lines print before the `deployed` line. `--no-retain` turns
retention off for one run. `--json` adds `retention`, `probe` and `failures` to the output, and
writes the other lines to standard error. A failure after the upload exits 1, because the site is
live then. Any other `edge.*` error exits 1 with its code.

Pages answers a missing path with the app shell when the folder has no top-level `404.html`. A
missing chunk then gets `200 text/html`, and the browser refuses it. With the `cloudflare` driver,
`lw deploy static` warns when the folder holds the asset folder (`edge.retention.dir`, default
`assets`) and no `404.html`:

```text
warn /home/ci/podcasts/out has assets/ and no 404.html: Pages answers a missing chunk with the app shell; add a top-level 404.html
```

The command only warns. A `404.html` changes the answer of every unknown route of a single-page
app on Pages, so the choice stays yours. What Bunny answers for a missing file is not verified yet.

## Running the Edge App {#running-the-edge-app}

The edge app is one Hono app that runs in front of your origin on the compute of the provider.
`createEdgeApp` builds it from the options of your project. On each request it runs these steps:

1. With `signedUrls`, it takes the canonical path of the request, or answers 400.
2. It redirects a locale segment in the wrong case, a legacy segment or a trailing slash to the
   canonical path.
3. It checks the signed URL on `signedUrls.prefixes` and answers 403 without a valid token.
4. A request with a crawler User-Agent goes to `crawler.gate`. An answer stops the request there.
5. It answers `/robots.txt` per tenant host and the image route. With `shell`, it serves any other
   GET or HEAD from the static assets of the Worker. Else it calls the origin. With `ssr`, a
   document always goes to the origin.
6. It injects the `<head>` tags into an HTML answer: canonical, hreflang and the page meta. An
   answer with `x-lw-ssr: 1` already has the head of the origin, so the step skips it.

```ts
// edge/app.mts
import { createEdgeApp } from '@launchwrighthq/edge/app';
import * as segments from './i18n.segments.mjs';

export default createEdgeApp({
  origin: 'https://origin.podcasts.example.com',
  segments,
  robots: { hosts: { 'admin.podcasts.example.com': 'none' }, default: { disallow: ['/api/'] } },
  signedUrls: { key: () => SIGNING_KEY, prefixes: ['/audio/'] },
  images: { widths: [320, 640, 1280], source: 'https://media.podcasts.example.com', mode: 'cloudflare' },
});
```

`lw i18n segments --out edge/i18n.segments.mjs` writes the `segments` module. The `originHeaders`
option sets the headers that the edge owns: the shared secret that the origin checks, and the geo
headers of the request. The edge removes a client copy of each of these headers before it sets its
own, so a caller cannot forge one.

### Serving the Client Shell {#serving-the-client-shell}

A Worker deployed with `--assets` gets the asset config of
[The Asset Config](#the-asset-config). With that config, the assets binding answers a path with no
file with 404, so it gives no shell for a client route such as `/episodes/42`. The `shell` option
adds the step that serves the shell from the binding:

```ts
export default createEdgeApp({
  origin: 'https://origin.podcasts.example.com',
  segments,
  shell: { exclude: ['/api/', '/feeds/'], routes: ['/v/'] },
});
```

The step runs after the crawler gate and before the origin, so head injection runs on the shell.
It does nothing when an edge route (`/robots.txt`, the image route) matched.

| Request | What the step does |
|---|---|
| GET or HEAD, last path segment has no `.` | Fetches `/` from the binding with the request headers and `redirect: 'manual'`. |
| GET or HEAD under a `routes` prefix | The same, for a route with a dot, such as `/v/1.2`. |
| GET or HEAD, other file-like path | Fetches the path from the binding as it is. A miss gives the 404 of the binding. |
| Another method, or a path under an `exclude` prefix | Goes to the origin. |

| Option | Default | Meaning |
|---|---|---|
| `binding` | `ASSETS` | The name of the assets binding in the Worker env. |
| `exclude` | `['/api/']` | Path prefixes that the origin answers. |
| `routes` | `[]` | Path prefixes that always get the shell. |

The step fetches `/`, never `/index.html`. Cloudflare serves `/` as `index.html` with no redirect,
and answers `/index.html` with `307 location: /` (the default `html_handling`,
`auto-trailing-slash`). A shell fetch of `/index.html` therefore sends every page into a redirect
loop.

The step never passes a redirect from the shell fetch to the browser. A 3xx answer other than 304
logs `edge.shell.redirect` at error level with the status, the `location` and the path. The
browser gets `502` with `cache-control: no-store`. A 304 passes through, because it answers a
conditional request.

The Workers entry gives the app the Worker env (`RequestContext.env` of `http`). When the env has
no binding of that name, each request that reaches the step throws `edge.app.shell` with the
binding name, and the browser gets 500.

### Server-Rendered Documents {#server-rendered-documents}

A web app with SSR on gets each document from its serving node app, which renders the page and
writes the head ([Pages and Loaders](../basics/pages-loaders.md#server-rendering)). Set `ssr: true`
on the edge app, so the edge does not answer a page with the shell:

```ts
export default createEdgeApp({
  origin: 'https://origin.podcasts.example.com',
  segments,
  ssr: true,
  shell: { exclude: ['/api/', '/feeds/'] },
});
```

With `ssr`, the `shell` step serves only a file-like path, such as `/assets/app-3f9a1c.js`, from the
binding. A GET or HEAD of a path whose last segment has no `.` goes to the origin. The edge still
answers the locale 301, the signed URLs, `robots.txt` and the image route. The origin marks each
document with `x-lw-ssr: 1` (`SSR_HEADER`), and the head step leaves such an answer as it is, so a
page gets no second head. The crawler gate still runs, so keep it for the pages with `ssr: false`.

### Building for a Compute Target {#building-for-a-compute-target}

The edge runtimes have no Node built-ins. `lw edge build` bundles the entry into one ES module
with no imports and replaces each Node-only import of the framework with a shim. A shim that runs
throws `edge.runtime.unavailable`:

```bash
lw edge build --target workers --entry edge/app.mts
lw edge build --target fastly --entry edge/app.mts
lw edge build --target bunny --entry edge/app.mts
```

The bundle goes to `dist/edge/<target>.mjs`. `--out` sets another file and `--minify` shrinks the
bundle. `lw edge build` wraps the default export of the entry in the runtime entry of the target
(`entries.workers`, `entries.fastly` or `entries.bunny` of `@launchwrighthq/http`).

An edge runtime has no process environment, so the build writes the config section `stamp` of the
project into the bundle. Every answer of the edge app, an origin answer too, carries `x-lw-release`
with that release id. Build with the `LW_*` variables of the CI run, so the edge app and the API
report one release. An app outside a built bundle has release `dev`. The option
`responseHeaders.release` is removed, and `createEdgeApp` throws `edge.app.release` for it.

### Deploying Workers per Tenant {#deploying-workers-per-tenant}

`lw edge deploy` builds the Workers bundle and deploys it with its static assets. Config
`edge.tenants` lists the tenants that get their own Worker:

```toml
[edge.tenants.acme]
options = { accountId = "..." }
vars = { TENANT = "acme" }
```

```bash
lw edge deploy --entry edge/app.mts --name podcasts-edge --assets public --tenant acme
lw edge deploy --entry edge/app.mts --name podcasts-edge --all-tenants
```

The Worker also gets the stamp as the variables `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and
`LW_BUILT_AT`. A tenant variable of the same name wins.

The Worker of a tenant is named `<name>-<slug>`. The `vars` of the tenant override the vars of
the bundle. The API token stays the one of `edge.providers.cloudflare`. The command checks every
slug against `edge.tenants` before the build, so an unknown slug deploys nothing.

`--workers-dev` turns on the `workers.dev` route of each Worker and prints its URL as
`url https://<name>.<subdomain>.workers.dev`. Without the flag, the deploy leaves that route as
it is. A deploy needs `accountId` only. The compute driver asks for `zoneId` when `lw edge plan`
or `lw edge apply` reads or writes the routes of `[compute]`.

### Cron and Mail Handlers {#cron-and-mail-handlers}

A Cloudflare Worker can also run on a cron and take mail from Email Routing. The app of
`createEdgeApp` has a setter for each:

```ts
// edge/app.mts
import { createEdgeApp } from '@launchwrighthq/edge/app';

export default createEdgeApp({ origin: 'https://origin.podcasts.example.com' })
  .scheduled(async (event) => {
    await fetch(`https://podcasts.example.com/health?at=${event.scheduledTime}`);
  }, { crons: ['*/5 * * * *'] })
  .email(async (message) => {
    if (!message.from.endsWith('@podcasts.example.com')) message.setReject('Unknown sender');
  });
```

`crons` holds 5-field cron expressions in UTC, and a bad one throws `edge.app.cron`. The email
handler gets the raw message, and `setReject` refuses the mail with a permanent SMTP error. Each
handler also gets `env`, the vars, secrets and bindings of the Worker.

`lw edge build --target workers` prints a `cron` line per expression and an `email handler` line.
A `fastly` or `bunny` build of an app with a handler throws `edge.build.handlers`. `lw edge deploy`
sets the cron triggers of the Worker after the upload. A cron trigger needs a `workers.dev`
subdomain on the Cloudflare account, so the deploy checks it before the upload. Without one it
stops with `edge.compute.subdomain` and writes nothing. Create the subdomain once in the Cloudflare
dashboard (Workers & Pages), or with `PUT /accounts/{id}/workers/subdomain`. The deploy does not route an address to the
Worker: set the Email Routing rule in Cloudflare. The [status app](status-app.md) deploys its Worker
with both handlers through `lw ops status edge deploy`.

## Deploying a Client {#deploying-a-client}

A reader has the client open, a deploy lands, and the reader opens a screen whose code is a lazy
chunk. The open `index.html` names a chunk that the new deploy does not have. When the host
answers that chunk with the app shell (`200 text/html`), the browser refuses it, and the screen
renders without its code. `lw edge deploy --assets` and `lw deploy static` close this gap in four
parts:

1. A missing hashed asset answers 404 from the static host. No Worker runs for it.
2. The edge app serves the shell for a route ([Serving the Client Shell](#serving-the-client-shell)).
3. After the deploy, a probe checks the shell and the asset 404 of each live host.
4. Each deploy carries the chunks of the last deploys, from the object store of the project.

The client reloads once when a chunk is still missing. [Stale Bundles](../clients-ui/client-apps.md#stale-bundles)
describes that reload. The settings of the `podcasts` web client:

```ts
edge: {
  // ...
  assets: { prefix: '/assets/', probe: ['https://www.podcasts.example.com'] },
  retention: { days: 14, deploys: 10 },
},
```

| Key | Default | Meaning |
|---|---|---|
| `assets.prefix` | `/assets/` | The URL prefix of the hashed assets. It starts and ends with `/`. |
| `assets.probe` | `[]` | The base URLs that the probe checks after a deploy. |
| `assets.probeTimeoutMs` | `15000` | The time limit of one probe request, in milliseconds. |
| `retention.enabled` | unset | Unset turns retention on when the `storage` module is installed or `retention.required` is `true`. |
| `retention.required` | `false` | `true` stops the deploy before the upload when the merge is skipped or fails. |
| `retention.prefix` | `chunk-archive` | The key prefix in the object store. |
| `retention.dir` | `assets` | The asset folder inside the deploy folder. |
| `retention.days` | `14` | The archive keeps the deploys of this many days. |
| `retention.deploys` | `10` | The archive keeps at least this many deploys. |

`retention.prefix` and `retention.dir` are relative paths with no `.` or `..` segment.

### The Asset Config {#the-asset-config}

`lw edge deploy --assets` sends this asset config with the bundle of each Worker, tenants
included:

| Field | Value | Effect |
|---|---|---|
| `not_found_handling` | `'none'` | A path with no file answers 404 from the binding. |
| `run_worker_first` | `['/*', '!/assets/*']` | Every route runs the Worker. A path under the prefix never does. |
| `html_handling` | not sent | Cloudflare applies `auto-trailing-slash`: `/` serves `index.html`. |

An asset request therefore never runs the Worker. A present chunk and a missing one both cost no
Worker request. `workerAssetsConfig(prefix)` of `@launchwrighthq/edge` gives the same object for
a custom deploy. A prefix that does not start and end with `/`, or `/` alone, throws
`edge.assets.prefix`. Without `--assets`, the command sends no asset config, so a config that a
project set by another path stays.

### Probing a Deploy {#probing-a-deploy}

`lw edge probe` sends three GET requests to each URL, with redirects off and a timeout of `assets.probeTimeoutMs` (default 15 seconds):

| Request | Passes when | Problem otherwise |
|---|---|---|
| `<url>/` | `200` and `text/html` | `redirect loop risk` for a 3xx, else `not the shell` |
| `<url>/lw-probe-route` | `200` and `text/html` | `redirect loop risk` for a 3xx, else `not the shell` |
| `<url><prefix>lw-probe-missing.js` | `404` | `shell served for a missing asset` for `200 text/html`, else `missing asset not 404` |

```bash
lw edge probe https://www.podcasts.example.com
lw edge probe --prefix /static/ --json
```

With no URL, the command probes `edge.assets.probe`, and with neither it exits 2. `--prefix`
overrides `edge.assets.prefix`. The command prints one line per request and exits 1 when a check
fails. A request that gets no answer fails with status 0 and `request failed: <message>`. `--json`
prints the results as one JSON array. The command needs no provider credential. A host with both
faults reads:

```text
ok   https://www.podcasts.example.com/ 200 text/html; charset=utf-8
FAIL https://www.podcasts.example.com/lw-probe-route 307 location / (redirect loop risk)
FAIL https://www.podcasts.example.com/assets/lw-probe-missing.js 200 text/html; charset=utf-8 (shell served for a missing asset)
```

`lw edge deploy` and `lw deploy static` run the probe on `edge.assets.probe` after the deploy. On
a failure they exit 1. The deploy is live then, so the message names the rollback. The text comes
from `rollbackHint` of the `compute` or `staticSite` driver. A driver without `rollbackHint` gets
the generic step:

| Host | Rollback in the message |
|---|---|
| Workers (`cloudflare` compute driver) | `wrangler rollback --name <worker>`, or `POST /accounts/<account id>/workers/scripts/<worker>/deployments` with the previous version id |
| Pages (`cloudflare` staticSite driver) | `POST /accounts/<account id>/pages/projects/<project>/deployments/<previous deployment id>/rollback`, or Rollback in the Pages dashboard |
| Another compute driver | Deploy the previous build of each Worker again with `lw edge deploy` |
| Another staticSite driver | Deploy the previous build folder again with `lw deploy static` |

### Keeping Old Chunks {#keeping-old-chunks}

Retention keeps the chunks of earlier deploys in each new deploy, so an open session still finds
its chunk. The archive is the object store of the `storage` module. The deploy command passes the
default storage driver of the environment. The config or `drivers.<env>.storage` must set
`storage.default`: the implicit `local` default is a folder on the deploy machine, and it counts
as no driver. [Drivers per Environment](../getting-started/configuration.md#drivers-per-environment)
shows the per-environment pick:

```ts
drivers: {
  production: { storage: 's3' },
},
```

```bash
lw --env production edge deploy --entry edge/app.mts --name podcasts-edge --assets dist/client
```

The deploy needs the write credential of that driver. Retention adds no env key.

Each deploy is one generation, named by the deploy time in milliseconds. Its files go to
`<retention.prefix>/<site>/<generation>/<path>`. The site is the Worker name, `<name>-<slug>` for
a tenant, or the Pages project. Retention runs in two calls around the upload:

| Call | When | What it does |
|---|---|---|
| Merge | Before the upload | Copies the build folder to a temporary folder. Copies each archived file of the window that the build lacks into `<copy>/<retention.dir>`, newest generation first. The upload sends the copy. |
| Finish | After the provider accepts the deploy | Archives the files of the build's own asset folder, as they were before the merge. Then it deletes each generation outside the window with `deletePrefix` on `<retention.prefix>/<site>/<generation>/`. |

The window holds each generation of the last `retention.days` days and the newest
`retention.deploys` generations, this deploy included. The build folder itself stays unchanged.
A file of the build always wins over an archived file of the same path. A provider error stops
the command before the finish call, so a failed deploy writes no generation.

Retention never archives or merges an HTML file (`.html`, `.htm`), a dotfile, a file under
`node_modules`, or a path with an empty, `.` or `..` segment. An archive key whose generation is
not a number is skipped and never deleted. The prune deletes only under the prefix of the site,
so a store that also holds media keeps its other objects.

A merged chunk adds no download. A browser loads only the chunks that its own `index.html` names.
For tenants, each Worker gets its own run, and every merge runs before the first upload. A
retained site prints one line, where `pruned` counts deleted objects:

```text
retained podcasts-web: merged 214, archived 31, pruned 29
```

### Skips and Failures {#skips-and-failures}

A skipped or failed retention does not stop the deploy by default. It prints one `warn` line on
standard error:

| Case | Line | With `retention.required = true` |
|---|---|---|
| `--no-retain` | `warn retention off for this run of <site>: --no-retain` | The deploy goes on. |
| `retention.enabled = false` | No line. | The deploy goes on. |
| No `storage` module and `enabled` unset | No line. | The next row applies. |
| No storage driver | `warn retention skipped: no storage driver for env <env>; run lw add storage or set drivers.<env>.storage` | Exit 1 before the upload. |
| No asset folder | `warn retention skipped: no <folder>/<retention.dir>` | Exit 1 before the upload. |
| A store or file call fails in the merge | `warn retention failed: <message>`, and the build folder ships as built | Exit 1 before the upload. |
| A store or file call fails in the finish | `warn retention archive failed: <message>`, exit 0 | Exit 1. The deploy is live. |

The exit 1 before the upload names the error `edge.retention.required`. `--json` adds the field
`retention` with `status` (`retained`, `skipped` or `failed`), `merged`, `archived`, `pruned` and
`reason`. `lw edge deploy --json` prints `{"deployments": [...], "probe": [...]}` with one entry
per Worker, and writes the probe lines to standard error.

## Managing API Tokens {#managing-api-tokens}

`lw edge tokens` manages Cloudflare API tokens with the token of `edge.providers.cloudflare`. That
token needs the permission "API Tokens Write".

| Command | What it does |
|---|---|
| `lw edge tokens list` | One line per token: id, status, name and expiry. It prints no value. |
| `lw edge tokens create NAME --permission NAME` | Creates a token with the named permission groups. `--zone`, `--account` and `--expires` narrow it. |
| `lw edge tokens roll ID_OR_NAME` | Gives a new value. The old value stops working. |
| `lw edge tokens delete ID_OR_NAME` | Deletes the token. |

`create` and `roll` write the value as the only line of standard output and every message to
standard error. The value goes straight into the secret store:

```bash
lw edge tokens roll deploy | lw env set CLOUDFLARE_API_TOKEN -
```

## Testing {#testing}

The `fake` provider needs no account and no network. Each driver of the module passes the contract
suite of its kind, and the real drivers replay recorded HTTP, so no test calls a provider. This
test signs an episode URL with the fake driver and checks the unsupported capability error:

```ts
import { EDGE, edgeProvider } from '@launchwrighthq/edge';
import { type App, createApp } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';

describe('edge', () => {
  let app: App | undefined;

  afterEach(async () => {
    await app?.shutdown();
  });

  it('signs an episode URL that expires', async () => {
    app = createApp({ providers: [edgeProvider], config: { edge: { capabilities: { signedUrl: 'fake' } } } });
    await app.boot();
    const signer = app.get(EDGE).capability('signedUrl');

    const url = await signer.sign('https://media.podcasts.example.com/audio/ep42.mp3', { expiresAt: 2_000_000_000 });

    expect(await signer.verify(url, 1_999_999_999)).toBe(true);
    expect(await signer.verify(url, 2_000_000_001)).toBe(false);
  });

  it('names the providers that have the capability', async () => {
    app = createApp({ providers: [edgeProvider], config: { edge: {} } });
    await app.boot();

    expect(() => app?.get(EDGE).capability('kv', 'bunny')).toThrow('Providers that support kv: cloudflare, fastly.');
  });
});
```

`@launchwrighthq/edge/testing` gives the contract suites (`purgeContract`, `signedUrlContract` and
one for each other kind), the fake drivers (`FakePurgeDriver`, `FakeSignedUrlDriver` and the
rest) and `replayMake`, which answers each call from the recorded exchanges of
`fixtures/replay/<provider>/<capability>.json`.

## Reference {#reference}

- [Module edge](../reference/modules/edge.md): the config keys, the env keys and every `lw edge` command.
- [Driver kind cdn](../reference/drivers/edge-cdn.md), [dns](../reference/drivers/edge-dns.md),
  [purge](../reference/drivers/edge-purge.md), [signedUrl](../reference/drivers/edge-signedUrl.md),
  [staticSite](../reference/drivers/edge-staticSite.md) and [compute](../reference/drivers/edge-compute.md):
  the contracts that this page uses. The other capabilities have a page each under Drivers.
- [Deployment](../getting-started/deployment.md): the deploy module, which puts the origin on servers.
- [File Storage](../digging-deeper/file-storage.md): the storage drivers that hold the chunk archive.
- [CI](ci.md): the workflows and `lw verify` that gate a change.
