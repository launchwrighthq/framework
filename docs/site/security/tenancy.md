---
title: Tenancy
sources:
  - modules/tenancy/README.md
  - modules/tenancy/ts/src/config.mts
  - modules/tenancy/ts/src/provider.mts
  - modules/tenancy/ts/src/permissions.mts
  - modules/tenancy/ts/src/services/tenants.mts
  - modules/tenancy/ts/src/services/domains.mts
  - modules/tenancy/ts/src/services/middleware.mts
  - modules/tenancy/ts/src/services/each.mts
  - modules/tenancy/ts/src/services/resolution.mts
  - modules/tenancy/ts/src/services/keys.mts
  - modules/tenancy/ts/src/drivers/resolver/fake.mts
  - modules/tenancy/ts/src/drivers/dns/fake.mts
  - modules/tenancy/ts/src/commands/tenant.command.mts
  - modules/tenancy/ts/src/commands/tenant-adopt.mts
  - modules/tenancy/ts/src/testing/index.mts
  - modules/tenancy/ts/src/testing/isolation.mts
synced:
  commit: 29ff05ad0
  hash: sha256:97f94d82264f29d647977a9edd51c4bf83262d731c78906a009ae506c64bf445
---

# Tenancy

- [Introduction](#introduction)
- [Single-Tenant Projects](#single-tenant-projects)
- [The Data of a Tenant](#the-data-of-a-tenant)
- [Resolving the Tenant of a Request](#resolving-the-tenant)
  - [Resolver Order](#resolver-order)
  - [The Resolvers](#the-resolvers)
  - [The Tenant Middleware](#the-tenant-middleware)
  - [Adding a Resolver](#adding-a-resolver)
- [Managing Tenants](#managing-tenants)
- [Work Outside a Request](#work-outside-a-request)
- [Converting a Single-Tenant Project](#converting-a-project)
- [Custom Domains](#custom-domains)
  - [Adding a Domain](#adding-a-domain)
  - [Verification](#verification)
  - [The Recheck Job](#the-recheck-job)
  - [DNS Drivers](#dns-drivers)
- [Brands](#brands)
- [Per-Tenant Keys](#per-tenant-keys)
- [Console Pages](#console-pages)
- [Testing](#testing)
  - [Proving Isolation](#proving-isolation)
- [Reference](#reference)

## Introduction {#introduction}

The `tenancy` module gives tenants to a project. It stores the tenant rows and finds the tenant of
each request. It loads a `brand.json` per tenant and verifies custom domains by DNS. It also gives
key prefixes for per-tenant config and secrets. All tenants share the tables, and the database client
keeps the rows of each tenant apart. The module is TypeScript only.

This page turns the `podcasts` project from [Installation](../getting-started/installation.md) into a
host for networks. Each network is a tenant. The network `acme` is served at
`acme.podcasts.example.com` and later at its own domain `shows.example.org`.

```bash
lw add tenancy
```

The module requires `db` and `rbac`. Without one of them, `createApp` fails with
`kernel.provider.missing`.

## Single-Tenant Projects {#single-tenant-projects}

A project with one tenant does not need this module. The `db` module has the default tenant id
`DEFAULT_TENANT_ID`, and the config `db.defaultTenant: true` binds it in each scope. Add `tenancy`
when a second tenant appears, then follow [Converting a Single-Tenant Project](#converting-a-project).

At boot, `seedDefault: true` inserts the default tenant row when it is missing. A second boot does
nothing. To insert the row in a migration, set `seedDefault: false` and use the SQL of
`defaultTenantSql({ slug, name }, db)`. With `db`, the table name follows the table map of that
database. Without it, the SQL uses the default table name.

## The Data of a Tenant {#the-data-of-a-tenant}

Each project table says whether its rows belong to tenants. `{ tenant: true }` in `table()` makes a
tenant table, and `{ tenant: false }` marks a table that all tenants share:

```ts
import { col, table } from '@launchwrighthq/db';

export const shows = table('app', 'shows', {
  id: col.id(),
  slug: col.text().unique(),
  title: col.text(),
}, { tenant: true });
```

A query on `shows` in a request then reads and writes only the rows of that tenant, and two networks
can both have the slug `daily-build`. A query with no tenant throws `db.tenant.missing`.
[Tables and Tenancy](../database/tables-tenancy.md#tenancy) explains the unique keys, the queries
and the raw SQL rule.

With this module installed, `lw check` applies two rules:

| Rule | It reports |
|---|---|
| `db.tenant.undeclared` | A table of `packages/db/src/schema/` with no `tenant` option. |
| `db.tenant.raw` | SQL text that names a tenant table outside `rawInTenant` and `acrossTenants`, and an `existing()` view that `sharedView()` does not wrap. The rule reads TypeScript and JavaScript files, and skips `tests/`. |

A cache key, a rate limit bucket and a storage key belong to no tenant by themselves. Use the view
of each module: `tenantCache` ([Cache](../digging-deeper/cache.md#keys-per-tenant)), `tenantLimiter`
([Rate Limiting](../basics/rate-limiting.md#counts-per-tenant)) and `tenantStorage`
([File Storage](../digging-deeper/file-storage.md#keys-per-tenant)).

## Resolving the Tenant of a Request {#resolving-the-tenant}

### Resolver Order {#resolver-order}

A resolver reads a hint from the request URL and headers: a tenant id, a slug or a custom domain
host. It never reads the body and never uses the database. `resolve.order` lists the resolvers.
The first one that gives a hint decides. When that tenant does not exist, or its custom domain is
not verified, the result is unknown and the next resolvers do not run. So `nobody.podcasts.example.com`
never falls through to the default tenant.

```ts
tenancy: {
  resolve: {
    order: ['host', 'header', 'single'],
    drivers: { host: { baseDomains: ['podcasts.example.com'] } },
  },
  domains: { reserved: ['podcasts.example.com'], maxPerTenant: 5 },
  brands: true,
},
```

### The Resolvers {#the-resolvers}

| Resolver | Settings | Gives |
|---|---|---|
| `host` | `baseDomains` (`[]`), `reserved` (`['www']`), `customDomains` (`true`), `hosts` (`{}`) | A host of `hosts` gives its slug, `localhost` included, before every other rule: `{ 'console.example.com': 'platform' }`. `<slug>.<base>` gives the slug. A base, a reserved name or a deeper subdomain gives nothing. Any other hostname is a custom domain hint. Another IP or `localhost` gives nothing. |
| `header` | `name` (`x-tenant`) | A tenant id or a slug from the header, for a trusted caller only. |
| `path` | `prefix` (`/t`) | The slug of `/t/<slug>` and `/t/<slug>/...`. |
| `single` | `tenantId` (`DEFAULT_TENANT_ID`) | That tenant for each request. Put it last. |
| `fake` | `hosts` | A fixed hint per host, for tests. |

Behind an edge with `http.forwardedHost`, the `host` resolver reads the trusted `X-Forwarded-Host`,
so it sees the host that the browser asked for. The tenant row of a hint stays in memory for
`cacheTtlMs` (5 seconds). `0` turns the cache off. A write through `TenantService` or
`DomainService` clears the cache in that process only. Other processes see a suspension or a removed
domain after `cacheTtlMs`, so keep it short.

### The Tenant Middleware {#the-tenant-middleware}

When the `http` provider is in the app, `tenancyProvider` puts one `tenantMiddleware()` first in
`HTTP_MIDDLEWARE`. Every route then runs in the tenant of its request. The middleware makes the
tenant the [ambient tenant](../database/tables-tenancy.md#the-ambient-tenant) of the queries. It
binds `TENANT_SCOPE` and `CURRENT_TENANT` in the request scope and sets `ctx.tenant`. A response that
streams its body keeps the tenant until the stream ends.

| Case | Answer |
|---|---|
| No tenant, or an unknown tenant | `404 { "error": "tenant_not_found" }` |
| A suspended tenant | `403 { "error": "tenant_suspended" }` |

`buildHonoApp` opens an empty tenant frame for each request, and the middleware fills it. When you
call the middleware from another server, wrap the request in `runInAppFrame(app, fn)` of
`@launchwrighthq/db`. Without a frame, the middleware throws `db.tenant.missing`. A request that
already runs as another tenant throws `db.tenant.rebound`.

An API key or an OAuth token works only on the hosts of its own tenant. On the host of another tenant
it gets 403 `api.key.tenant` (see [Guards](../basics/guards.md#refusals)).

Only a trusted caller can name the tenant with `X-Tenant`. For any other caller the header has no
effect. `tenantMiddleware({ trust })` decides who is trusted. The default is `ctx.trusted === true`.

> [!WARNING]
> Never set `trusted` from a value that the caller sends without proof. A caller that you trust by
> mistake can read and write the data of any tenant.

### Adding a Resolver {#adding-a-resolver}

A project adds a resolver in the `register()` of a provider, and names it in `resolve.order`. It
must pass `resolverContract`:

```ts
app.get(TENANT_RESOLVERS).extend('subdomain-id', (cfg) => new SubdomainIdResolver(cfg));
```

See the [resolver driver page](../reference/drivers/tenancy-resolver.md).

## Managing Tenants {#managing-tenants}

`TenantService` (token `TENANTS`) holds the tenant rows. `get(id)` and `bySlug(slug)` need no
actor, because resolution uses them. The other methods are platform actions: `list`, `page`,
`read`, `create`, `update` and `setStatus`. The actor needs `tenancy.read` or `tenancy.write` in the
default tenant. A global role assignment also gives it. A missing leaf throws `tenancy.denied`.
`page(actor, { q, limit, offset })` gives `{ rows, total }`, newest first. A limit outside 1 to
`tenancy.pageMax` (default 200) or a negative offset throws `db.page.invalid`.

```ts
import { TENANTS } from '@launchwrighthq/tenancy';

const acme = await app.get(TENANTS).create(platformAdmin, { slug: 'acme', name: 'Acme Audio' });
```

A slug is one DNS label: `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`. It is the subdomain, the
`/t/<slug>` segment and the brand folder name. It never changes. A taken slug throws
`tenancy.tenant.exists`. The default tenant cannot be suspended (`tenancy.tenant.default`).
`mine(actor)` gives the active tenants where the user holds a role, for a tenant switcher, and needs
no leaf. A tenant admin renames the own tenant with `rename`, which needs `tenancy.write` in that
tenant.

## Work Outside a Request {#work-outside-a-request}

A job runs as the tenant that dispatched it, and an outbox listener as the tenant of its event. See
[The Tenant of a Job](../digging-deeper/queues.md#the-tenant-of-a-job). Three more tools name the
tenant of other work:

| Tool | What it does |
|---|---|
| `forEachTenant(fn)` | Runs `fn(tenant)` once per active tenant, by slug and one after the other. An error of `fn` stops the loop and reaches the caller. |
| `asTenantSlug(slug, fn)` | Runs `fn(tenant)` as one tenant, active or suspended. An unknown slug throws `tenancy.tenant.unknown`. |
| `lw --tenant <slug> <command>` | Runs a module command or a project command as that tenant. See [Running as a Tenant](../getting-started/lw-cli.md#running-as-a-tenant). |

```ts
import { forEachTenant } from '@launchwrighthq/tenancy';

await forEachTenant(async (tenant) => {
  const rows = await db.select().from(shows); // the shows of this tenant
  log.info('podcasts.shows.counted', { tenant: tenant.slug, shows: rows.length });
});
```

Both functions use the tenants of the app that booted last in the process, and throw
`tenancy.unbound` without one. For an app that only registers its providers, pass its service as the
third argument: `asTenantSlug(slug, fn, app.get(TENANTS))`.

For scheduled work, `schedule(name, cron, def, { tenants: 'each' })` starts one job per active
tenant. The module gives the queue its active tenants through the token `ACTIVE_TENANTS`. See
[One Job per Tenant](../digging-deeper/scheduling.md#one-job-per-tenant).

## Converting a Single-Tenant Project {#converting-a-project}

`lw tenant adopt` writes the migrations that turn filled tables into tenant tables. It compares the
table declarations with the snapshot of the last `lw db diff`. It changes no database. Every row that
exists gets the default tenant.

1. Add `{ tenant: true }` or `{ tenant: false }` to each `table()` call. Remove a `tenantId` column
   that you declared by hand from a table with `tenant: true`. Do not run `lw db diff` yet: its
   `ADD COLUMN` has no default and fails on a filled table.
2. Remove `db.defaultTenant` from the config in the same release. With the key and a tenant table,
   the app does not boot and gives `tenancy.db.defaultTenant`.
3. Name the tenant of each job, schedule and script that runs outside a request.
4. Write the migrations, and review the SQL:

   ```bash
   lw tenant adopt
   ```

5. Run `lw db diff <name>` when the command reports other schema changes. Then run `lw db migrate`.
6. In the next release, when no replica of the release before `tenant_id` is left, drop the column
   default:

   ```bash
   lw tenant adopt --drop-default
   ```

The command writes these files, each with the next free number:

| File | Content |
|---|---|
| `<n>_tenant_adopt_columns.sql` | Adds `tenant_id` with the default `DEFAULT_TENANT_ID`. Postgres rewrites no table. |
| `<n>_tenant_adopt_indexes.sql` | Builds each new index with `CREATE INDEX CONCURRENTLY`, outside a transaction. See [A Migration Outside a Transaction](../database/migrations.md#outside-a-transaction). |
| `<n>_tenant_adopt_keys.sql` | Drops each old unique key and puts the key with the tenant in its place, primary keys included. |
| `<n>_tenant_adopt_default.sql` | Drops the column default (`--drop-default`). |

The command exits 1 and writes nothing when a person must act first. It then names each case:

- a foreign key that points at a changed unique key
- a table with a nullable `tenant_id`
- a table that also gets a new name

A folder with no snapshot of a diff throws `tenancy.adopt.state`.

> [!WARNING]
> After the keys file, an `ON CONFLICT` on an old unique key in a replica of the last release finds
> no key and fails. An insert without `ON CONFLICT` still passes. Plan the rollout for a quiet hour
> when the last release writes with `ON CONFLICT`.

## Custom Domains {#custom-domains}

### Adding a Domain {#adding-a-domain}

`DomainService` (token `TENANT_DOMAINS`) adds a domain to a tenant and gives the DNS record that the
tenant must create:

```ts
import { TENANT_DOMAINS } from '@launchwrighthq/tenancy';

const { record } = await app.get(TENANT_DOMAINS).add(actor, tenantId, 'shows.example.org');
```

The record is `{ type: 'TXT', name: '_lw-verify.shows.example.org', value: 'lw-verify=<token>' }`. The
token is random. `list`, `add`, `verify` and `remove` need `tenancy.domains` in the tenant of the
domain. `add` refuses these names:

| Code | Name |
|---|---|
| `tenancy.domain.invalid` | Not a hostname. |
| `tenancy.domain.public_suffix` | A public suffix, private entries included, such as `co.uk` or `github.io`. |
| `tenancy.domain.reserved` | A reserved name or a subdomain of one. |
| `tenancy.domain.exists` | A second add of the same name. |
| `tenancy.domain.limit` | More than `domains.maxPerTenant` (20) domains. |

### Verification {#verification}

`verify(actor, tenantId, id)` (the console button) or the recheck job reads the TXT values through
the DNS driver and compares each with `safeEqual`. Only a `verified` domain resolves to its tenant.

| Before | Record found | Record missing |
|---|---|---|
| `pending` | `verified` | `pending`, or `failed` after `domains.pendingTtlMs` (7 days) |
| `verified` | `verified` | `failed` |
| `failed` | `verified` | `failed` |

One hostname is `verified` for one tenant only. When another tenant has it, the check gives `taken`
and the state is `failed`. A lookup failure throws `tenancy.dns.lookup` and changes nothing.

### The Recheck Job {#the-recheck-job}

With the `queue` module, boot schedules the job `tenancy.domains.recheck` on `domains.recheckCron`
(`*/5 * * * *`, UTC). Each run checks every `pending` domain and each other domain whose last check
is older than `domains.recheckEveryMs` (1 day), at most `domains.recheckLimit` (100) per run. Set
`domains.recheckCron` to `false` to schedule nothing, and call `recheckDomains` from your own
scheduler. Without `queue`, nothing is scheduled.

### DNS Drivers {#dns-drivers}

`dns.default` names the DNS driver: `doh`, `authoritative` or `fake`. The `doh` driver asks a
DNS-over-HTTPS server (`url`, `timeoutMs`). The `authoritative` driver asks the name servers of the
domain. A record saved a minute ago shows at once, because no resolver cache holds an old answer. See
the [DNS driver page](../reference/drivers/tenancy-dns.md).

## Brands {#brands}

A tenant can have its own brand. With `brands: true`, boot reads
`assets/brand/<slug>/brand.json` for every tenant folder and fails on the first bad file with the
key `tenancy.brands.dir`. Asset paths in the file are relative to its folder. `BrandLoader.load(slug)`
checks the file against `brandSchema` and checks that each asset exists. The `brand` module owns the
schema and the build of icons and og cards.

## Per-Tenant Keys {#per-tenant-keys}

`tenantKey(tenantId, key)` gives `tenant.<tenantId>.<key>`. A secret store or the `config` module
keeps a per-tenant value under it. `tenantKeyPrefix(tenantId)` gives the prefix for `list(prefix)`.

```ts
const apiKey = await app.get(SECRETS).driver().get(tenantKey(tenantId, 'MAILGUN_API_KEY'));
```

## Console Pages {#console-pages}

`tenancyConsole` of `@launchwrighthq/tenancy/console` adds the tenant and domain endpoints under
`/v1/console`:

```ts
consoleRoutes(app, { extensions: [tenancyConsole] });
```

| Endpoints | Leaf |
|---|---|
| `GET`, `POST /domains`, `POST /domains/:id/verify`, `POST /domains/:id/remove` | `tenancy.domains` |
| `GET /tenants`, `GET /tenants/:id` | `tenancy.read` |
| `POST /tenants`, `POST /tenants/:id` | `tenancy.write` |
| `GET /tenants/mine` | `console.enter` |

The domain endpoints act in the tenant of the actor. The tenant endpoints are platform actions, so a
tenant admin gets 403 `tenancy.denied`. Each write endpoint writes an [audit row](audit-log.md).

## Testing {#testing}

The module has a fake resolver and a fake DNS driver. The test below adds the domain
`shows.example.org` to the tenant `acme` and publishes the record in the fake DNS. Then it checks that
the domain resolves only after the check:

```ts
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { DomainService, domains, FakeDnsLookup, seedDefaultTenant, TenantService, tenancyPermissions, tenants } from '@launchwrighthq/tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SYSTEM: Actor = { userId: 'system', tenantId: DEFAULT_TENANT_ID, via: 'system' };

let db: Awaited<ReturnType<typeof createTestDb>>;
let dns: FakeDnsLookup;
let service: DomainService;
let acme: string;

beforeEach(async () => {
  db = await createTestDb([tenants, domains, roles, rolePermissions, userRoles]);
  const rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, tenancyPermissions]));
  await seedDefaultTenant(db);
  dns = new FakeDnsLookup();
  service = new DomainService(db, rbac, () => dns, { reserved: ['podcasts.example.com'], recheckEveryMs: 86_400_000, pendingTtlMs: 604_800_000, maxPerTenant: 5 });
  acme = (await new TenantService(db, rbac).create(SYSTEM, { slug: 'acme', name: 'Acme Audio' })).id;
});

afterEach(async () => {
  await db.close();
});

describe('custom domain', () => {
  it('resolves to its tenant after the TXT record appears', async () => {
    const { domain, record } = await service.add(SYSTEM, acme, 'shows.example.org');
    expect(await service.tenantOf('shows.example.org')).toBeUndefined();
    dns.set(record.name, [record.value]);
    expect((await service.check(domain.id)).outcome).toBe('verified');
    expect(await service.tenantOf('shows.example.org')).toBe(acme);
  });
});
```

`FakeTenantResolver` takes `hosts`, a map from host to hint, and keeps the URLs it saw in `seen`.
Run `resolverContract` and `dnsContract` from `@launchwrighthq/tenancy/testing` on your own drivers.

The write methods of `TenantService` (`create`, `rename`, `setStatus`, `update`) and of
`DomainService` (`add`, `remove`, `verify`, `check`) take an optional `{ tx }` and then run in the
transaction of the caller. The permission check through `rbac` reads outside it. See [Joining a
Transaction](../architecture/kernel-container.md#joining-a-transaction).

### Proving Isolation {#proving-isolation}

`tenantIsolation` of `@launchwrighthq/tenancy/testing` proves that the tenants of your project stay
apart. Run it in an integration test on a booted app. `appRoutes` stands for the route tables that
the app gives to `buildHonoApp`, and `signIn` for your own test helper:

```ts
import { registeredTables } from '@launchwrighthq/db';
import { tenantIsolation } from '@launchwrighthq/tenancy/testing';
import '@podcasts/db/schema/shows';

it('keeps the tenants apart', async () => {
  const result = await tenantIsolation({
    app,
    tables: registeredTables(),
    routes: [appRoutes],
    headers: async (tenant) => ({ cookie: await signIn(tenant.id) }),
  });
  expect(result.tables).toContain('app.shows');
  expect(result.calls).toContainEqual({ path: '/v1/shows', status: 200 });
});
```

The check makes two tenants and gives each one a row in every tenant table. The unique keys that
start with the tenant hold equal values. As the first tenant, it reads each table and calls each GET
route. Then it updates and deletes every row that it reaches. The rows stay in the test database.

| Option | Meaning |
|---|---|
| `app` | A booted app on a test database. |
| `tables` | The tables. `registeredTables()` lists the ones of the schema files that the test imports. |
| `routes` | The route tables. Without them, the check calls no route. |
| `headers` | The headers of a user of the tenant. Give the user every leaf, else a 403 hides a leak. |
| `values` | Column values per table, for a check constraint or a type that the check does not know: `{ 'app.shows': () => ({ slug: 'daily' }) }`. |

`result.tables` names the checked tables. `result.calls` holds the path and the status of each call,
and the status is `null` for a route that gave no answer in time.

A leak throws `tenancy.isolation.leak` with one line per table or route. When two tenants cannot hold
one value of a unique key, the code is `tenancy.isolation.key`. A project with no tenant table gets
`tenancy.isolation.empty`.

The check finds a leak in a route by the id or a text value of the other tenant. It cannot see a leak
of numbers only, a route that takes an id in the query string, or a write route.

## Reference {#reference}

- [Module tenancy](../reference/modules/tenancy.md): config keys, tables and leaves.
- [Driver kind resolver](../reference/drivers/tenancy-resolver.md) and
  [Driver kind dns](../reference/drivers/tenancy-dns.md).
- [Tables and Tenancy](../database/tables-tenancy.md): tenant tables and the ambient tenant.
- [Authorization](authorization.md): roles and assignments per tenant.
- [Audit Log](audit-log.md): the audit rows of tenant and domain changes.
- [Secrets](secrets.md): stores that hold per-tenant keys.
