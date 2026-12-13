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
  - modules/tenancy/ts/src/services/resolution.mts
  - modules/tenancy/ts/src/services/keys.mts
  - modules/tenancy/ts/src/drivers/resolver/fake.mts
  - modules/tenancy/ts/src/drivers/dns/fake.mts
  - modules/tenancy/ts/src/testing/index.mts
synced:
  commit: 29ff05ad0
  hash: sha256:97f94d82264f29d647977a9edd51c4bf83262d731c78906a009ae506c64bf445
---

# Tenancy

- [Introduction](#introduction)
- [Single-Tenant Projects](#single-tenant-projects)
- [Resolving the Tenant of a Request](#resolving-the-tenant)
  - [Resolver Order](#resolver-order)
  - [The Resolvers](#the-resolvers)
  - [The Tenant Middleware](#the-tenant-middleware)
  - [Adding a Resolver](#adding-a-resolver)
- [Managing Tenants](#managing-tenants)
- [Custom Domains](#custom-domains)
  - [Adding a Domain](#adding-a-domain)
  - [Verification](#verification)
  - [The Recheck Job](#the-recheck-job)
  - [DNS Drivers](#dns-drivers)
- [Brands](#brands)
- [Per-Tenant Keys](#per-tenant-keys)
- [Console Pages](#console-pages)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `tenancy` module gives tenants to a project. It stores the tenant rows and finds the tenant of
each request. It loads a `brand.json` per tenant and verifies custom domains by DNS. It also gives
key prefixes for per-tenant config and secrets. Isolation is a tenant filter in the data layer of each
module. Each tenant-scoped table has a `tenant_id` column. The module is TypeScript only.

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
when a second tenant appears. At boot, `seedDefault: true` inserts the default tenant row when it is
missing. A second boot does nothing. To insert the row in a migration, set `seedDefault: false` and
use the SQL of `defaultTenantSql({ slug, name }, db)`. With `db`, the table name follows the table
map of that database. Without it, the SQL uses the default table name.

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
`HTTP_MIDDLEWARE`. Every route then runs in the tenant of its request. The middleware binds
`TENANT_SCOPE` and `CURRENT_TENANT` in the request scope and sets `ctx.tenant`.

| Case | Answer |
|---|---|
| No tenant, or an unknown tenant | `404 { "error": "tenant_not_found" }` |
| A suspended tenant | `403 { "error": "tenant_suspended" }` |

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

## Reference {#reference}

- [Module tenancy](../reference/modules/tenancy.md): config keys, tables and leaves.
- [Driver kind resolver](../reference/drivers/tenancy-resolver.md) and
  [Driver kind dns](../reference/drivers/tenancy-dns.md).
- [Authorization](authorization.md): roles and assignments per tenant.
- [Audit Log](audit-log.md): the audit rows of tenant and domain changes.
- [Secrets](secrets.md): stores that hold per-tenant keys.
