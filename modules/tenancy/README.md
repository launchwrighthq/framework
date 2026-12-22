# tenancy

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/tenancy` gives tenants to a Launchwright project: the tenant rows, the tenant of
each request, a `brand.json` per tenant, custom domains with DNS verification, and key prefixes
for per-tenant config and secrets. The module is TS only.

A single-tenant project does not need this module. The `db` module gives the default tenant id
(`DEFAULT_TENANT_ID`), and `db.defaultTenant: true` binds it in each scope.

## What it gives

| Part | Exports |
|---|---|
| Tables | `tenants` (`tenancy_tenants`), `domains` (`tenancy_domains`), also from `@launchwrighthq/tenancy/schema` |
| Tenants | `TenantService`, `TENANT_PAGE_MAX`, `seedDefaultTenant`, `defaultTenantSql`, token `TENANTS` |
| Resolution | `TenantResolver` kind, `ResolverManager`, `TenantResolution`, `tenantMiddleware`, tokens `TENANT_RESOLVERS`, `TENANT_RESOLUTION`, `CURRENT_TENANT` |
| Resolvers | `HostTenantResolver`, `HeaderTenantResolver`, `PathTenantResolver`, `SingleTenantResolver`, `FakeTenantResolver` |
| Work per tenant | `forEachTenant`, `asTenantSlug` |
| Brands | `brandSchema`, `Brand`, `BrandLoader`, `BRAND_VARIANTS`, token `BRANDS` |
| Custom domains | `DomainService`, `verificationRecord`, `recheckDomains`, `RECHECK_DOMAINS_JOB`, token `TENANT_DOMAINS` |
| Events | `tenantCreated`, `tenantUpdated`, `domainAdded`, `domainRemoved`, `domainStateChanged` (`contracts/events/tenancy.json`). `TenantService` and `DomainService` emit each one after the change commits. |
| DNS | `DnsLookup` kind, `DnsManager`, `DohDnsLookup`, `AuthoritativeDnsLookup`, `FakeDnsLookup`, token `TENANCY_DNS` |
| Keys | `tenantKey`, `tenantKeyPrefix`, `parseTenantKey` |
| Provider | `tenancyProvider`, config schema `tenancyConfig` |
| Leaves | `tenancyPermissions`: `tenancy.read`, `tenancy.write`, `tenancy.domains` |
| Commands | `lw tenant adopt [--drop-default]` (`commands/tenant.command.mts`) |
| Console | `@launchwrighthq/tenancy/console`: `tenancyConsole` and the wire schemas (see Console) |
| Testing | `@launchwrighthq/tenancy/testing`: `tenantIsolation`, `dnsContract`, `DNS_SEED`, `resolverContract`, `RESOLVER_URLS` |

The provider requires `db` and `rbac`. Without one of them, `createApp` fails with
`kernel.provider.missing`.

## Config keys

Section `tenancy`. Each key has a default.

| Key | Default | Meaning |
|---|---|---|
| `resolve.order` | `['single']` | The resolvers in the order they run. At least one. |
| `resolve.drivers.<name>` | `{}` | The config of each resolver. |
| `dns.default` | `doh` | The DNS driver of the domain check: `doh`, `authoritative` or `fake`. |
| `dns.drivers.<name>` | `{}` | The config of each DNS driver. |
| `domains.reserved` | `[]` | Hostnames that no tenant can add, with their subdomains. The `host` base domains are added. |
| `domains.recheckEveryMs` | 1 day | A verified or failed domain is checked again after this time. |
| `domains.recheckCron` | `*/5 * * * *` | The cron (UTC) of the recheck job with the `queue` module. `false` schedules nothing. A bad cron fails boot. |
| `domains.recheckLimit` | 100 | At most this many domains per recheck run. |
| `domains.pendingTtlMs` | 7 days | A pending domain becomes failed when its record is still missing after this time. |
| `domains.maxPerTenant` | `20` | The domain limit of one tenant. |
| `brands` | `false` | `true`, or `{ enabled, dir }`. `dir` defaults to `assets/brand`. |
| `seedDefault` | `true` | Boot inserts the default tenant row when it is missing. |
| `defaultTenant.slug`, `.name` | `default`, `Default` | The slug and the name of the default tenant row. |
| `cacheTtlMs` | `5000` | How long a resolved tenant stays in memory. `0` turns the cache off. Other processes see a suspension or a removed domain only after this time. |
| `pageMax` | `200` | The largest page of `TenantService.page` and of the console tenant list. A larger page gives `db.page.invalid`. |

Boot refuses `db.defaultTenant: true` with `tenancy.db.defaultTenant` when a table of the process has
`tenant: true`. With both, work that forgot its tenant would write to the default tenant. A project
without such a table keeps the key.

Boot builds each resolver and each DNS driver. A bad value fails boot with `BootError` that names
the key, for example `tenancy.resolve.drivers.host.baseDomains.0`. When `seedDefault` is true and
the table does not exist, boot fails with `tenancy.seed` (key `tenancy.seedDefault`). When
`brands` is on, boot reads every `brand.json` and fails on the first bad file (key
`tenancy.brands.dir`, context `file`).

## Tables

- `tenancy_tenants`: `id`, `slug` (unique), `name`, `status` (`active` or `suspended`),
  `created_at`. The default tenant row has the id `DEFAULT_TENANT_ID` of `db`.
- `tenancy_domains`: `id`, `tenant_id` (foreign key, cascade), `hostname`, `verification_token`,
  `state` (`pending`, `verified` or `failed`), `checked_at`, `verified_at`, `created_at`. Unique
  on `(tenant_id, hostname)`. `TenantScope` filters this table.

Insert the default tenant row in one of two ways:

- At boot, with `seedDefault: true`. A second boot does nothing.
- In a migration, with the SQL of `defaultTenantSql({ slug, name }, db?)`. With `db`, the table
  name follows its table map. Set `seedDefault: false`.

## Tenants

`TenantService` (`app.get(TENANTS)`):

- `get(id)` and `bySlug(slug)` need no actor. Resolution uses them.
- `list`, `page`, `read`, `create`, `update` and `setStatus` are platform actions. The actor needs
  `tenancy.read` or `tenancy.write` in the default tenant. A global role assignment also gives it.
- `page(actor, { q, limit, offset })` gives `{ rows, total }`, newest first. `q` matches a part of
  the slug or the name, in any case. A limit outside 1 to 200 or a negative offset throws `db.page.invalid`.
- `read(actor, id)` throws `tenancy.tenant.not-found` for a missing tenant.
- `update(actor, id, { name?, status? })` changes the name and the status. The slug never changes.
- `active()` gives every active tenant by slug. It needs no actor, so only server code calls it.
- `mine(actor)` gives the active tenants where the user holds a role, by name. It needs no leaf. It
  reads the roles through `RbacService.rolesOf`, once per active tenant, or once for a global role.
- `rename` needs `tenancy.write` in the tenant itself.
- The default tenant cannot be suspended (`tenancy.tenant.default`).
- A missing leaf throws `tenancy.denied`. A taken slug throws `tenancy.tenant.exists`.

A slug is one DNS label: `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`. It is the subdomain, the
`/t/<slug>` segment and the brand folder name.

## Work outside a request

`forEachTenant(fn)` runs `fn(tenant)` once per active tenant, by slug and one after the other, with
that tenant as the ambient tenant. An error of `fn` stops the loop and reaches the caller.
`asTenantSlug(slug, fn)` runs `fn(tenant)` as one tenant, active or suspended, for a command that
takes a slug. An unknown slug throws `tenancy.tenant.unknown`. Both use the tenants of the app that
booted last in the process. Without a booted app they throw `tenancy.unbound`. For an app that only
registers its providers, pass its service: `asTenantSlug(slug, fn, app.get(TENANTS))`.

`lw --tenant <slug> <command>` runs a module command or a project command as that tenant, for
example `lw --tenant acme report` for a project command `report`. The flag stands before the command
word.

With the `queue` module in the app, the provider binds `ACTIVE_TENANTS`, so
`schedule(name, cron, def, { tenants: 'each' })` starts one job per active tenant. An app can bind
its own `ACTIVE_TENANTS` before the tenancy provider boots.

## Convert a single-tenant project

`lw tenant adopt` writes the migrations that turn filled tables into tenant tables. It reads the
declarations and the snapshot of the last `lw db diff`, and it changes no database.

1. Add `{ tenant: true }` or `{ tenant: false }` to each `table()` call. Do not run `lw db diff` yet:
   its `ADD COLUMN` has no default and fails on a filled table.
2. Remove `db.defaultTenant` from the config in the same release. The tenancy provider does not boot
   with the key and a tenant table. A job, a schedule or a script without a request then names its
   tenant: see Work outside a request.
3. Run `lw tenant adopt`, review the SQL files, then run `lw db diff <name>` when the command
   reports other schema changes.
4. In the next release, run `lw tenant adopt --drop-default`.

| File | Content |
|---|---|
| `<n>_tenant_adopt_columns.sql` | Adds `tenant_id` with the constant default `DEFAULT_TENANT_ID`. Postgres rewrites no table. |
| `<n>_tenant_adopt_indexes.sql` | Builds each new index with `CREATE INDEX CONCURRENTLY`. Its first line, `-- lw:no-transaction`, marks a file that runs outside a transaction. |
| `<n>_tenant_adopt_keys.sql` | Drops each old unique key and puts the key with the tenant in its place, primary keys included. |
| `<n>_tenant_adopt_default.sql` | Drops the column default (`--drop-default`). Apply it when no replica of the release before `tenant_id` is left. |

- The command exits 1 and writes nothing when a person must act first. It names a foreign key that
  points at a changed unique key, a table with a nullable `tenant_id`, and a table that also gets a
  new name.
- After the keys file, `ON CONFLICT (number)` of an old replica finds no key and fails. An insert
  without `ON CONFLICT` still passes.
- A folder without the snapshot of a diff throws `tenancy.adopt.state`.

## Test that tenants stay apart

`tenantIsolation` of `@launchwrighthq/tenancy/testing` proves it on the tables and the routes of a
project. Run it in an integration test on a booted app:

```ts
import '@app/db/schema/orders';

it('keeps the tenants apart', async () => {
  const result = await tenantIsolation({
    app,
    tables: registeredTables(),
    routes: [appRoutes],
    headers: async (tenant) => ({ cookie: await signIn(tenant.id) }),
  });
  expect(result.calls).toContainEqual({ path: '/v1/orders', status: 200 });
});
```

It makes tenants A and B and gives each one a row in every table with `tenant: true`. The unique
keys that start with the tenant hold equal values. As tenant A, it reads each table, calls each GET
route on a domain of A, then updates and deletes every row that it reaches. Each path parameter
gets the id of each row of B, and the equal value. The rows stay in the database.

| Option | Meaning |
|---|---|
| `app` | A booted app on a test database. |
| `tables` | The tables. `registeredTables()` lists the ones of the schema files that the test imports. |
| `routes` | The route tables that the app gives to `buildHonoApp`. Without it, the check calls no route. |
| `headers` | The headers of a user of the tenant. Give the user every leaf, else a 403 hides a leak. |
| `values` | Column values per table, for a check constraint or a type that the check does not know: `{ 'app.orders': () => ({ status: 'open' }) }`. |

| Error code | Cause |
|---|---|
| `tenancy.isolation.leak` | One line per leak, with the table or the route. |
| `tenancy.isolation.key` | Two tenants cannot hold the same value of a unique key in the database. |
| `tenancy.isolation.insert`, `.value`, `.cycle` | The check cannot make a row. The message names the table. |
| `tenancy.isolation.host` | The resolvers do not read a verified domain, so no route can answer as A. |
| `tenancy.isolation.http` | `routes` is set, and `@launchwrighthq/http` is not installed. |
| `tenancy.isolation.empty` | No table has `tenant: true`. |

The result gives the checked tables, and the path and status of each call. A route shows a leak by
the UUID key or a text column of the row of B. The check cannot see a leak of numbers only, a route
that takes an id in the query string, or a write route.

## Resolution

A resolver reads a `TenantHint` from the request URL and headers: a tenant id, a slug, or a
custom domain host. It never reads the body and never uses the database. `tenantMiddleware`
passes `ctx.host` of the `http` module as `host`. Behind an edge with `http.forwardedHost`, that
is the trusted `X-Forwarded-Host`, so the `host` resolver reads the host that the browser asked
for and not the host of the origin.

| Resolver | Config | Gives |
|---|---|---|
| `host` | `baseDomains` (`[]`), `reserved` (`['www']`), `customDomains` (`true`), `hosts` (`{}`) | It reads `host` of the input, else the host of the URL. A host of `hosts` (host to tenant slug, such as the console host): its slug, before every other rule, `localhost` included. `<slug>.<base>`: the slug. A base, a reserved or a deeper subdomain: null. Any other hostname: a custom domain hint. Another IP or `localhost`: null. |
| `header` | `name` (`x-tenant`) | A tenant id or a slug from the header, for a trusted caller only. |
| `path` | `prefix` (`/t`) | The slug of `/t/<slug>` and `/t/<slug>/...`. |
| `single` | `tenantId` (`DEFAULT_TENANT_ID`) | That tenant for each request. Put it last. |
| `fake` | `hosts` (host to hint) | A fixed hint per host, for tests. |

`TenantResolution.resolve({ req, trusted })` runs the resolvers in `resolve.order`. The first
resolver that gives a hint decides. When that tenant does not exist, or the custom domain is not
verified, the result is `unknown` and the next resolvers do not run. So `nobody.example.com`
never falls through to the default tenant. The tenant row of a hint stays in memory for
`cacheTtlMs`. A write through `TenantService` or `DomainService` clears the cache in this process.

`tenantMiddleware(opts?)` is a route group middleware `(ctx, next) => Promise<Response>`. The
context is structural, `{ req: Request; container; trusted?; tenant? }`. When the `http` provider
is in the app, `tenancyProvider` boot puts one `tenantMiddleware()` first in `HTTP_MIDDLEWARE`, so
every route (module routes that read `TENANT_SCOPE` included) runs in the tenant of its request.
`http` is an optional peer: without it the module mounts nothing.

- On success it calls `bindRequestTenant` of `@launchwrighthq/db`, which makes the tenant the ambient
  tenant and binds `TENANT_SCOPE` in the request scope. Then it binds `CURRENT_TENANT`, sets
  `ctx.tenant`, and runs `next`.
- `bindRequestTenant` needs the tenant frame that `http` opens for each request. A caller without `http`
  wraps the request in `runInTenantFrame` of `@launchwrighthq/db`, else `db.tenant.missing` is
  thrown. A request that already runs as another tenant throws `db.tenant.rebound`.
- No tenant, or an unknown tenant: `404 { "error": "tenant_not_found" }`.
- A suspended tenant: `403 { "error": "tenant_suspended" }`.
- `opts.trust(ctx)` decides whether the caller is trusted. The default is `ctx.trusted === true`.
  Only a trusted caller can name the tenant with `X-Tenant`. For any other caller, the header has
  no effect. Never set `trusted` from a value that the caller sends without proof.

A project adds a resolver with `app.get(TENANT_RESOLVERS).extend(name, factory)` in its provider's
`register()`, and names it in `resolve.order`. It must pass `resolverContract`.

## Brands

The `brand.json` schema and the loader live in the `brand` module (`@launchwrighthq/brand`). `tenancy` re-exports `brandSchema`, `Brand`, `BrandInput`, `LoadedBrand`,
`BRAND_FILE` and `BRAND_VARIANTS` from it, and `BrandLoader` with the `tenancy.brand.*` error
codes. The brand module README lists every key; the build of icons, the manifest and og cards is
`lw brand build`.

`brand.json` lives in `<brands.dir>/<slug>/brand.json`. Asset paths are relative to that folder
and cannot leave it. Unknown keys are refused. A file of the earlier tenancy schema still parses to
the same value. Since the move, `icons` and `og` are optional, because a brand with masters
derives its icons and its og card.

`BrandLoader.load(slug)` checks the file against `brandSchema` and checks that each asset exists.
Errors: `tenancy.brand.missing`, `tenancy.brand.invalid` (context `key`), `tenancy.brand.asset`
(context `key`), `tenancy.brand.slug`, `tenancy.brand.read`, `tenancy.brand.dir`. A loaded brand
stays in memory until `reload()`.

## Custom domains

1. `DomainService.add(actor, tenantId, hostname)` adds a `pending` domain and gives the record:
   `TXT _lw-verify.<hostname>` with the value `lw-verify=<token>`. The token is 24 random bytes.
2. The tenant creates the record at its DNS provider.
3. `verify(actor, tenantId, id)` (the console button) or the recheck job calls `check(id)`. The
   check reads the TXT values through the `DnsLookup` driver and compares each with `safeEqual`.

| Before | Record found | Record missing |
|---|---|---|
| `pending` | `verified` | `pending`, or `failed` after `pendingTtlMs` |
| `verified` | `verified` | `failed` |
| `failed` | `verified` | `failed` |

- Only a `verified` domain resolves to its tenant.
- One hostname is `verified` for one tenant only. When another tenant has it, the check gives
  `taken` and the state is `failed`. The check holds an advisory lock on the hostname.
- A lookup failure throws `tenancy.dns.lookup` and changes nothing.
- `add` refuses a name that is not a hostname (`tenancy.domain.invalid`), a public suffix of the
  Public Suffix List, private entries included, such as `co.uk` or `github.io`
  (`tenancy.domain.public_suffix`, through `tldts`), a reserved name or a
  subdomain of one (`tenancy.domain.reserved`), a second add (`tenancy.domain.exists`) and a
  domain over `maxPerTenant` (`tenancy.domain.limit`).
- `list`, `add`, `verify` and `remove` need `tenancy.domains` in the tenant of the domain. Each
  query of one tenant goes through `scopedQuery` with that tenant's scope.

`recheckDomains(app.get(TENANT_DOMAINS), { limit, log })` is the job function. It checks every
`pending` domain and each `verified` or `failed` domain whose last check is older than
`recheckEveryMs`. It gives the count of each outcome and of lookup errors.

When the `queue` module is installed and its provider is in the app, boot schedules the job
`recheckDomainsJob` (`RECHECK_DOMAINS_JOB`, `tenancy.domains.recheck`) on `domains.recheckCron`,
every 5 minutes by default, with at most `domains.recheckLimit` domains per run. Shutdown removes
the schedule. `queue` is an optional peer: without it, nothing is scheduled, and a project runs
`recheckDomains` from its own scheduler. Set `domains.recheckCron` to `false` to schedule nothing.

## Drivers

Kind `dns` (spec version `2`): `txt(name)` gives the TXT values, joined when DNS splits a value.
`records(name, type)` gives the records of `A`, `AAAA`, `CNAME`, `MX`, `NS`, `TXT`, `SRV` or `CAA`
(`DNS_RECORD_TYPES`). A host name in an answer is lower case without the trailing dot:
`10 mail.example.com` for `MX`, `www.example.com` for `CNAME` (`recordText`). `[]` means no
record. A failure rejects with `tenancy.dns.lookup`.

| Driver | Config keys |
|---|---|
| `doh` | `url` (`https://cloudflare-dns.com/dns-query`), `timeoutMs` (`5000`). It sends `GET ?name=<name>&type=<type>` with `accept: application/dns-json` through `fetch`. |
| `authoritative` | `url`, `timeoutMs` (`3000`), `maxServers` (`3`). An authoritative read: it finds the NS of the name, else of each parent, and their IPv4 addresses over DoH, then asks up to `maxServers` of them over plain DNS (`node:dns`). So a record saved a minute ago is seen, and no resolver cache holds an old "no such record". When no name server is found or the question fails, it gives the DoH answer and keeps the reason in `lastFallback`. |
| `fake` | `records` (name to TXT values), `typed` (name to type to values), `failing` (names). `set(name, values, type?)` and `fail(name)` change them in a test. |

Kind `resolver` (spec version `1`): `resolve({ req, trusted, host? })` gives a `TenantHint` or null. The
drivers are in the Resolution table above.

## Per-tenant keys

`tenantKey(tenantId, key)` gives `tenant.<tenantId>.<key>`. A secret store or the `config` module
keeps a per-tenant value under it. The key uses only letters, digits, `_`, `.` and `-`, so each
`secrets` driver and the dotenv format accept it. `tenantKeyPrefix(tenantId)` gives the prefix for
`list(prefix)`.

## Console

`@launchwrighthq/tenancy/console` gives the extension `tenancyConsole` and the wire schemas
(`domainSchema`, `tenantSchema`, `tenantPageSchema`, `tenantOptionSchema` and their `...View` types).
The paths are under `/v1/console`.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.tenancy.domains.list` | GET | `/domains` | `tenancy.domains` |
| `console.tenancy.domains.add` | POST | `/domains` | `tenancy.domains` |
| `console.tenancy.domains.verify` | POST | `/domains/:id/verify` | `tenancy.domains` |
| `console.tenancy.domains.remove` | POST | `/domains/:id/remove` | `tenancy.domains` |
| `console.tenancy.tenants.list` | GET | `/tenants` | `tenancy.read` |
| `console.tenancy.tenants.mine` | GET | `/tenants/mine` | `console.enter` |
| `console.tenancy.tenants.get` | GET | `/tenants/:id` | `tenancy.read` |
| `console.tenancy.tenants.create` | POST | `/tenants` | `tenancy.write` |
| `console.tenancy.tenants.update` | POST | `/tenants/:id` | `tenancy.write` |

The domain endpoints act in the tenant of the actor. The tenant endpoints are platform actions:
the service checks the leaf in the default tenant, so a tenant admin gets 403 `tenancy.denied`.
`GET /tenants` takes `q`, `page` and `pageSize` (default 25, max 200). `GET /tenants/mine` gives
`{ id, name, slug }` rows for the tenant switcher of the console. It comes before `/tenants/:id`,
so it matches first. Each write endpoint writes an audit row. A refusal to suspend the default
tenant answers 400 `tenancy.tenant.default`.

```ts
consoleRoutes(app, { extensions: [tenancyConsole] });
```

## Example

```ts
// launchwright.config.ts (part)
tenancy: {
  resolve: {
    order: ['host', 'header', 'single'],
    drivers: { host: { baseDomains: ['example.com'] } },
  },
  brands: true,
},

// Every route gets its tenant: tenancyProvider mounts tenantMiddleware() in HTTP_MIDDLEWARE.
import { TENANT_DOMAINS, tenantKey } from '@launchwrighthq/tenancy';

// The console "add domain" handler:
const { record } = await app.get(TENANT_DOMAINS).add(actor, tenantId, 'shop.customer.org');
// record: { type: 'TXT', name: '_lw-verify.shop.customer.org', value: 'lw-verify=...' }

// A per-tenant secret:
const apiKey = await app.get(SECRETS).driver().get(tenantKey(tenantId, 'MAILGUN_API_KEY'));
```

## Tests

- `ts/tests/contract/` runs `dnsContract` against `fake` and against `doh` with the recorded
  answers in `fixtures/doh/responses.json`, and `resolverContract` against each resolver.
- `ts/tests/unit/` runs on PGlite. No test calls a live resolver.
- `ts/tests/integration/` runs the migrations of `lw tenant adopt` on a filled database in Postgres,
  parallel requests, streams and jobs of two tenants in one app, and `tenantIsolation` on planted
  leaks.

## Links

- Reference: [tenancy](../../docs/site/reference/modules/tenancy.md).
- Guide: [Tenancy](../../docs/site/security/tenancy.md).
