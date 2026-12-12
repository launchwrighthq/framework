---
title: Proxies
sources:
  - modules/proxy/README.md
  - modules/proxy/module.toml
  - modules/proxy/env.toml
  - modules/proxy/ts/src/config.mts
  - modules/proxy/ts/src/index.mts
  - modules/proxy/ts/src/events.mts
  - modules/proxy/ts/src/provider.mts
  - modules/proxy/ts/src/services/pool.mts
  - modules/proxy/ts/src/services/allocator.mts
  - modules/proxy/ts/src/services/sync.mts
  - modules/proxy/ts/src/services/breaker.mts
  - modules/proxy/ts/src/services/agent.mts
  - modules/proxy/ts/src/services/probe.mts
  - modules/proxy/ts/src/services/probe-settings.mts
  - modules/proxy/ts/src/services/gateway.mts
  - modules/proxy/ts/src/services/dial.mts
  - modules/proxy/ts/src/commands/proxy.command.mts
  - modules/proxy/ts/src/drivers/proxy/contract.mts
  - modules/proxy/ts/src/drivers/proxy/fake.mts
  - modules/proxy/ts/src/testing/index.mts
  - modules/proxy/py/src/launchwright/proxy/__init__.py
  - modules/proxy/py/src/launchwright/proxy/provider.py
  - modules/proxy/py/src/launchwright/proxy/services/pool.py
  - modules/proxy/py/src/launchwright/proxy/services/events.py
  - contracts/events/proxy.json
synced:
  commit: d3d670711
  hash: sha256:441265481697ab5dac957c3559982fdb5f98428a68fd894c8235e6368a31b121
---

# Proxies

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuring Profiles](#configuring-providers)
  - [Gateway Providers](#gateway-providers)
  - [The Mobile Control API](#the-mobile-control-api)
- [Tasks and Failover](#tasks-and-failover)
- [Assigning and Probing](#leasing-and-probing)
- [Choosing an Exit](#choosing-an-exit)
  - [Gateway and Mobile Sessions](#gateway-sessions)
- [Sending Requests Through a Proxy](#sending-requests-through-a-proxy)
- [Faults and Bans](#faults-and-bans)
  - [Fault Scopes](#fault-scopes)
- [Transactions and Events](#transactions-and-events)
- [The Circuit Breaker](#the-circuit-breaker)
- [The Pool Tables](#the-pool-tables)
- [Sync](#sync)
- [The lw proxy Commands](#lw-proxy-commands)
- [Env Profiles](#env-profiles)
- [The Python Side](#python-extras)
- [Keeping Passwords Out of Logs](#keeping-passwords-out-of-logs)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `proxy` module gives each holder an exit address for one kind of traffic. A profile is one
proxy account or plan, such as a Webshare plan, an IPRoyal gateway or a mobile proxy daemon. A
task names a chain of profiles, and every exit is a row of one pool in the database. The pool
counts the load of an exit per task, and a ban keeps a refused exit out of one task. This page
gives the `podcasts` feed fetcher one stable address for each show, because some feed hosts block
datacenter addresses.

## Adding the Module {#adding-the-module}

Add the module to the `podcasts` project:

```bash
lw add proxy
```

The module requires `kernel`, `db` and `secrets`, so `lw add` installs all three. It also needs the
`queue` module when a profile lists its exits (see [Sync](#sync)). `lw add` writes this line into
`launchwright.config.ts` and imports `envProfiles` from `@launchwrighthq/kernel`:

```ts
proxy: envProfiles(process.env, 'PROXY', { tasks: [] }),
```

[Env Profiles](#env-profiles) explains the line. The module merges the env key families of
`modules/proxy/env.toml` into `env.toml`, such as `PROXY_<NAME>_DRIVER` and `PROXY_TASK_<TASK>`.
The module has a TypeScript package, `@launchwrighthq/proxy`, and a Python distribution,
`launchwright-proxy`, with the same drivers and the same rules.

## Configuring Profiles {#configuring-providers}

A profile is a name, a driver and the fields of that driver. Any number of profiles can use one
driver. The `podcasts` project has a datacenter plan and a residential plan of one Webshare account,
and an IPRoyal gateway:

```ts
modules: {
  // ...
  proxy: {
    profiles: {
      webshare_dc: { driver: 'webshare', apiKey: process.env['PROXY_WEBSHARE_DC_API_KEY'] },
      webshare_re: { driver: 'webshare', apiKey: process.env['PROXY_WEBSHARE_RE_API_KEY'], planId: '10002' },
      iproyal: { driver: 'iproyal', username: process.env['PROXY_IPROYAL_USERNAME'], password: process.env['PROXY_IPROYAL_PASSWORD'] },
    },
    tasks: {
      feeds: { chain: 'webshare_dc|webshare_re', maxPerExit: 5 },
      charts: { chain: 'webshare_re|iproyal', maxPerExit: 1, strictCountry: true },
      artwork: 'direct',
    },
    defaultCountry: 'US',
  },
},
```

A profile name has lower case letters, digits and `_`. The names `direct` and `task` are reserved.
Two plans of one Webshare account are two profiles with the same key and another `planId`. The
profile name appears in every exit row, assignment, ban, log line and breaker key.

Boot builds every profile. A missing or unknown field fails boot with a `BootError` that names the
key, for example `proxy.profiles.webshare_re.apiKey`. An unknown driver names
`proxy.profiles.<name>.driver`. A number field also takes a numeric string, because an env key
gives a string. The keys `default`, `order`, `drivers` and `bindings` of the earlier model fail boot.

| Key | Default | Meaning |
|---|---|---|
| `profiles.<name>` | none | One profile: `driver` and the fields of that driver. |
| `tasks.<task>` | none | A chain, or an object with `chain` (see [Tasks and Failover](#tasks-and-failover)). |
| `fallback` | none | The chain of a task without an entry. |
| `defaultCountry` | none | The target country when the caller and the task name none. |
| `cooldownMs` | `60000` | How long a profile is skipped after a `PROVIDER` fault. |
| `reasonMax` | `500` | The longest fault or ban reason that the pool stores and logs, in characters. A longer one is cut. |
| `sync.everyMs` | `1800000` | The interval of `proxy.sync`, 30 minutes. |

The module has these drivers:

| Driver | Source of addresses | Capabilities |
|---|---|---|
| `webshare` | The Webshare REST API: the proxy list of one plan and the replace call. | `inventory`, `country`, `replace` |
| `dataimpulse` | The gateway `gw.dataimpulse.com`. | `country` |
| `iproyal` | The gateway `geo.iproyal.com:12321`. | `country` |
| `mobile` | The control API of a mobile proxy daemon. | `country`, `rotate` |
| `fake` | Memory. | All. |

The `webshare` driver takes `apiKey` (required), `planId`, `countries`, `scheme`, `pageSize`
(default `100`), `inventoryTtlMs` (default `300000`) and `maxPages`, the most list pages of one
read (default `100`). The `probeUrl` field of a driver sets the probe target (default
`https://api.ipify.org/?format=json`), and `probeTimeoutMs` sets its timeout (default `10000`). The other probe fields are in [Assigning and Probing](#leasing-and-probing).
`pool.profiles.extend(driver, factory)` adds a driver kind of your own.

### Gateway Providers {#gateway-providers}

`dataimpulse` and `iproyal` are gateways: one host, many sessions. A sticky session is part of the
user name or the password, so no list of exits exists. A gateway profile serves every country,
unless its `countries` field limits it.

`dataimpulse` takes `login` and `password`, a rotating `port` (default `823`) and `stickyPorts`
(default `{ from: 10000, to: 20000 }`). `iproyal` takes `username` and `password`, without session
parameters, and `port` (default `12321`). Both take `host`, `scheme` and `sessionTtlMinutes`
(default `120`).

A client such as sing-box dials an IPv4 address, not a host name. Set `dialIpv4: true` on the
profile, and each new lease resolves the gateway host and puts its first global IPv4 address in
`host`:

```ts
proxy: {
  profiles: {
    dataimpulse: { driver: 'dataimpulse', login, password, dialIpv4: true },
  },
},
```

The lease skips private, shared, loopback, link-local, multicast and reserved addresses. A
resolver with no answer throws `proxy.gateway.resolve` with scope `TRANSIENT`. Only addresses that
are not global throw it with scope `PROVIDER`, so the breaker skips the profile. A held sticky
lease keeps its address until it ends, and the next lease resolves again. The proxy id and the
session in the credentials do not change. The gateway schemes are `http` and `socks5`, so no TLS
name needs the host name.

### The Mobile Control API {#the-mobile-control-api}

A mobile proxy daemon implements an HTTP API, and the `mobile` driver is its client. The profile
takes `url` (required), `token` and `timeoutMs`. With `token` set, every request sends
`Authorization: Bearer <token>`:

| Request | Answer |
|---|---|
| `GET /pick?identity=<id>&sticky=1` | `200` and an endpoint, or `503` when no modem is up. Optional `country` and `exclude`. |
| `POST /rotate` with `{"id": "<endpoint id>"}` | `200` and the endpoint with its new `exitIp`. |
| `GET /status?id=<endpoint id>` | `200` and the state `up`, `rotating` or `down`. |

The driver maps `down`, a 401, a 402, a 403 and a refused connection to a `PROVIDER` fault. It maps
`rotating`, a 503 and a timeout to `TRANSIENT`, and a 404 to `SESSION`.

## Tasks and Failover {#tasks-and-failover}

A task is a kind of traffic that your code names, such as `feeds` or `charts`. The config gives each
task a chain of profiles, left first. A string value is the short form of `{ chain }`. The chain
`direct` alone means no proxy, so the `artwork` task above dials direct.

| Field | Default | Meaning |
|---|---|---|
| `chain` | required | Profiles joined by `\|`, left first. A profile may appear once. |
| `required` | `true` | No candidate throws `proxy.unavailable`. With `false`, `assign` gives `null` and the caller dials direct. |
| `maxPerExit` | none | The most live assignments of this task on one exit. `1` gives each holder its own exit. |
| `country` | `defaultCountry` | The target country when the caller passes none. |
| `strictCountry` | `false` | `true`: no fallback to the nearest country. |

`fallback` is the chain of a task without an entry. Without `fallback`, such a task throws
`proxy.task.unrouted` with the task name. A silent direct dial would show the server address, so
the module never dials direct for an unknown task.

A chain that names an unknown profile, names one profile twice or mixes `direct` with profiles fails
boot with the key `proxy.tasks.<task>`, or `proxy.fallback`. Failover happens at assignment only. A
new assignment takes the first profile that has a candidate. A live assignment stays while its
profile is anywhere in the chain. When you drop a profile from a chain, its holders get a new exit
at their next `assign`.

## Assigning and Probing {#leasing-and-probing}

`app.get(PROXY)` gives the `ProxyPool`. `assign(holder, task, { country, subject })` gives the live
exit of the holder in the task, or a new one. The holder is your own id, such as `show:17`:

```ts
import { PROXY } from '@launchwrighthq/proxy';

const pool = app.get(PROXY);
const assignment = await pool.assign('show:17', 'feeds', { country: 'DE' });
```

An `Assignment` has `id`, `holder`, `task`, `profile`, `exitId`, `exit`, `assignedAt` and, for a
session, `expiresAt`. `exit` is a `ProxyEndpoint`. `exitId` is the row id
`<profile>:<external_id>`. `assign` gives `null` for a `direct` task, and for a task with
`required: false` that finds no exit.

When no profile of the chain has an exit, `assign` throws `proxy.unavailable`. That error is a
`ProxyFault`, and `context.attempts` lists each profile with its outcome and reason. A lost race
for one holder or one exit retries once, then throws `proxy.assign.race`.

| Method | What it does |
|---|---|
| `release(holder, task)` | Releases the live assignment as `released`. |
| `probe(assignment)` | Sends one request through the exit, tells the breaker, and writes the exit address and country of a passing probe. |
| `check(assignment)` | Passes for a closed profile, throws `proxy.provider.open` for an open one, and probes a half-open one. |
| `rotate(assignment)` | Gives the endpoint a new exit address. Needs the capability `rotate`, which `mobile` has. |
| `load(task)` | The live assignments per exit inside one task, with profile and country. |
| `status()` | Per profile: the breaker state, the valid exits per country, the live assignments per task and the ban count. |

`probe` never throws for a network failure. It returns
`{ ok, fault, exitIp, country, reason, token, status }`. `token` is the fault token that set the
fault, and `status` is the HTTP status that set it. Build a public code from these two fields, and
never parse `reason`.

A profile of `webshare`, `dataimpulse` or `iproyal` takes these probe fields:

| Field | Default | What it does |
|---|---|---|
| `probeUrls` | `[probeUrl]` | 1 to 3 targets, asked in order through the same proxy, each with `probeTimeoutMs`. |
| `probeIpv4` | `false` | `true`: an IPv6 exit is `SESSION`, with the reason `exit <ip> is not IPv4`. |
| `faultTokens` | per driver | Provider error tokens by scope. See [Fault Scopes](#fault-scopes). |

Set `probeUrl` or `probeUrls`, not both. Both fail boot with the key
`proxy.profiles.<name>.probeUrls`. The first failed answer ends the probe with its result. When
every answer passes, they must give one exit address, else the result is `SESSION` with the reason
`origins disagree: <a>, <b>`. The first answer that names a country gives the country:

```ts
dataimpulse: {
  driver: 'dataimpulse', login, password,
  probeUrls: ['https://api.ipify.org/?format=json', 'https://1.1.1.1/cdn-cgi/trace'],
  probeIpv4: true,
},
```

A target can answer JSON, a plain address, or `key=value` lines as `https://1.1.1.1/cdn-cgi/trace`
gives. In the lines, `ip=` gives the address and `loc=` the country. `XX` and `T1` give no country.

A rotating session gives a new exit per request, so two targets disagree by design. Keep one
target for a rotating profile. To keep each probe answer, wrap `probeFetch` (Python
`probe_fetch`) of the driver and store what it returns under your own policy.

The default probe fetch reads the first 4096 bytes of an answer (`PROBE_BODY_MAX_BYTES`) and drops
the rest, because the answer comes through a third-party proxy. A probe compares IPv6 addresses in
their canonical form, so `2001:DB8:0:0::7` and `2001:db8::7` are one exit.

## Choosing an Exit {#choosing-an-exit}

`assign` runs the same steps in TypeScript and Python, on the same tables:

1. Route: `tasks.<task>`, then `fallback`, else `proxy.task.unrouted`.
2. Keep: the live assignment stays while its exit is valid, unexpired and not banned, and while its
   profile is in the chain. Otherwise the pool releases it with a reason.
3. Target country: the `country` of the caller, then of the task, then `defaultCountry`.
4. Candidates: the valid, unexpired and unbanned exits of the chain under `maxPerExit`, and one new
   session for each gateway or mobile profile.
5. Country first: the target country on any profile of the chain. Else the nearest served country,
   unless the task sets `strictCountry`.
6. Profile order: the leftmost profile that has a candidate.
7. Closest: when the holder had an exit in this task, the same /24 wins, then the same /16. IPv6
   uses /64, then /48.
8. Least loaded: the fewest live assignments of this task, then the oldest `last_seen_at`, then the
   lower id.

The country comes before the profile. A `feeds` holder in Germany gets a German exit of
`webshare_re` before a US exit of `webshare_dc`. Nearness is the distance between country
centroids, and a tie goes to the lower ISO code. The centroid table is
`fixtures/geo/country-centroids.json`. The npm package and the wheel carry a copy, so an installed
proxy reads its own table. The load counts one task only, so ten `feeds`
holders on an exit leave the `charts` count of that exit at zero.

Step 4 asks the claim filter for each listed exit. The default, `defaultClaimFilter`, passes an
exit under `maxPerExit`. A project binds its own `ClaimFilter` to the token `PROXY_CLAIM_FILTER`,
for example to keep a holder off one exit, and calls `defaultClaimFilter` to keep the load cap.
See [Policy Tokens](../architecture/kernel-container.md#policy-tokens).

### Gateway and Mobile Sessions {#gateway-sessions}

A driver without the `inventory` capability mints a sticky session for the holder. The pool stores
the session as an exit row, with the session key as `external_id` and the session end as
`expires_at`. An expired session gives the holder a new session in the same country. A `mobile`
profile asks `GET /pick`, and a 503 there means no candidate for that profile. A mobile `rotate`
keeps the row and writes the new exit address.

## Sending Requests Through a Proxy {#sending-requests-through-a-proxy}

`proxyAgent(assignment)` returns an undici dispatcher for an `http`, `https` or `socks5` proxy. In
Python, `exit.url()` gives the proxy URL to the HTTP client:

::: code-group

```ts [TypeScript]
import { PROXY, proxyAgent } from '@launchwrighthq/proxy';
import { fetch } from 'undici';

const pool = app.get(PROXY);
const assignment = await pool.assign('show:17', 'feeds', { country: 'DE' });
if (assignment !== null) {
  const response = await fetch('https://feeds.example.com/show-17.xml', { dispatcher: proxyAgent(assignment) });
  if (response.status === 403) {
    await pool.report(assignment, 'SESSION', { reason: 'refused by the feed host', subject: 'feeds.example.com' });
  }
}
```

```python [Python]
import httpx
from launchwright.proxy import ProxyPool

pool = await container.get(ProxyPool)
assignment = await pool.assign("show:17", "feeds", country="DE")
if assignment is not None:
    async with httpx.AsyncClient(proxy=assignment.exit.url()) as client:
        response = await client.get("https://feeds.example.com/show-17.xml")
    if response.status_code == 403:
        await pool.report(
            assignment, "SESSION", reason="refused by the feed host", subject="feeds.example.com"
        )
```

:::

## Faults and Bans {#faults-and-bans}

`report(assignment, scope, { reason, subject })` tells the pool what your code saw:

| Scope | What the pool does |
|---|---|
| `SESSION` | Bans the exit for the task, and for the subject when you give one. Releases the assignment as `banned`. |
| `PROVIDER` | Opens the breaker of the profile for `cooldownMs`. New assignments skip the profile. Live assignments stay. |
| `TRANSIENT` | Nothing. |

A ban has no end, and a sync never clears it. A ban of one task leaves the exit free for every
other task. A subject ban applies only when the caller passes the same `subject` to `assign`.
`ban(exitId, task, { reason, subject })` writes a ban without an assignment. A ban of the whole task
releases its live assignments on that exit. The reason holds at most 500 characters, and the pool
removes the exit password from it.

### Fault Scopes {#fault-scopes}

A failed driver call throws `ProxyFault` with a scope. The scope says how far the fault reaches:

| Scope | Meaning |
|---|---|
| `SESSION` | This one exit or session is bad. |
| `PROVIDER` | The whole profile is bad: a refused account, no balance, a dead gateway. |
| `TRANSIENT` | Nothing is known: a timeout, a 429, a 5xx. |

Both languages classify a probe by the same rules. A 407 from the proxy or the target, and a 401,
402 or 403 from the proxy, is `PROVIDER`. A 429 or a 5xx is `TRANSIENT`. Another proxy status is
`SESSION`, and so is an exit address that is not the expected exit. A refused connection is
`SESSION` for an inventory proxy and `PROVIDER` for a gateway or a daemon. A refused connection
carries the code `ECONNREFUSED`. An error text with only the word `refused` is `TRANSIENT`. A
timeout and any other
error is `TRANSIENT`. A JSON answer with `country`, `country_code` or `countryCode` gives the exit
country.

A provider can name the fault in its answer. `faultTokens` of a profile maps such tokens to a
scope: `{ PROVIDER?: string[], SESSION?: string[], TRANSIENT?: string[] }`. A token found as a
whole word in the body of a non-2xx answer, or in the text of a proxy error, sets its scope, with
the reason `fault token <token>`. The scopes are checked in the order `PROVIDER`, `SESSION`,
`TRANSIENT`, and the first token that matches wins. The result names the token in `token`. A token
in the body of an answer also gives the status of that answer in `status`, and a token in the text
of a proxy error gives no status. `dataimpulse` has the default
`{ PROVIDER: ['TRAFFIC_EXHAUSTED'] }`, and a `faultTokens` field replaces it. The other drivers
have no default.

## Transactions and Events {#transactions-and-events}

`assign`, `release`, `report` and `ban` take the transaction of the caller as `tx`. With `tx`,
every query of the call runs in that transaction, and a rollback of the caller removes the
assignments and the bans of the call. Each write opens a savepoint, so a lost race rolls back only
its own statements:

```ts
await db.transaction(async (tx) => {
  const assignment = await pool.assign('show:17', 'feeds', { country: 'DE', tx });
  await pool.release('show:2', 'feeds', { tx });
  await pool.ban('dc:3101', 'feeds', { reason: 'refused', tx });
});
```

The pool emits an event on the kernel event bus after each change. With the `queue` outbox, the
relay delivers it. `contracts/events/proxy.json` lists the names and the payload schemas:

| Event | When |
|---|---|
| `proxy.assignment_created` | `assign` wrote a new assignment. A live assignment that `assign` gives again emits nothing. |
| `proxy.assignment_released` | An assignment ended. `reason` is its release reason, such as `released`, `banned` or `exit_invalid`. |
| `proxy.exit_banned` | A new ban. `subject` is null for a ban of the whole task, and `released` counts the assignments that it ended. |
| `proxy.fault_reported` | A `SESSION` or a `PROVIDER` report. A `TRANSIENT` report emits nothing. |

The TS constants are `assignmentCreated`, `assignmentReleased`, `exitBanned` and `faultReported`.
The Python constants are `ASSIGNMENT_CREATED`, `ASSIGNMENT_RELEASED`, `EXIT_BANNED` and
`FAULT_REPORTED`. Both languages send the same payload keys.

## The Circuit Breaker {#the-circuit-breaker}

Each profile has one breaker. A `PROVIDER` fault from `report()`, `probe()`, `rotate()` or a sync
opens the profile for `cooldownMs`. While it is open, `assign` skips it and tries the next profile
of the chain. After `cooldownMs` the profile is half open. One caller gets the probe, and every
other caller still skips the profile.

- The probe passes, or gives `SESSION`: the profile closes.
- The probe gives `PROVIDER`: the profile opens again for `cooldownMs`.
- The probe gives `TRANSIENT`: the next caller gets the probe.

When the `cache` module is installed and its driver keeps values, the breaker state lives in the
cache, under the key `proxy:breaker:<profile>`. Every process on one Redis then sees one state. A
cache outage reads as a closed profile, so an outage never blocks an assignment. Without the cache,
each process keeps its own state. TypeScript and Python write the same keys, so both share one state.

Each replica would then trip its own breaker, so the TypeScript boot of a deployed environment
refuses a breaker without a shared cache. It fails with `kernel.driver.local` and names the key
`cache.default`. Add the `cache` module with a shared driver such as `redis`. For an app with one
replica, add `proxy.breaker.memory` to `kernel.allowLocalDrivers`.

## The Pool Tables {#the-pool-tables}

The pool lives in three tables. `lw db schema` and `lw db diff` read them from
`@launchwrighthq/proxy/schema`. The physical names are `proxy_exits`, `proxy_assignments` and
`proxy_bans`, unless the table map renames them.

| Table | One row is | Keys |
|---|---|---|
| `proxy.exits` | One exit of one profile, with its endpoint, `exit_ip`, `country`, `valid` and `expires_at`. | Primary key `id`, unique `(profile, external_id)`. |
| `proxy.assignments` | One holder in one task, kept after release as history with a `release_reason`. | One live row per `(task, holder)`. |
| `proxy.bans` | One exit kept out of one task, with an optional `subject`. | Primary key `(exit_id, task, subject)`. |

The `secret` column holds the proxy password sealed with the sealed box of the `secrets` module.
The sealed value is bound to its row, so a value that moves to another row does not open
(`proxy.exit.sealed`). A release reason is `exit_invalid`, `exit_expired`, `banned`,
`chain_changed` or `released`.

> [!WARNING]
> The pool needs a key for `secrets.sealed` in each process that lists `proxy`, TS and Python alike.
> Without it, boot fails with a `BootError` that names `secrets.sealed.key`. A process without
> `proxy` and without a sealing key still boots, as
> [A Process Without a Sealing Key](../security/secrets.md#process-without-a-sealing-key) shows.

## Sync {#sync}

`proxy.sync` writes the exit list of each inventory profile, such as `webshare_dc`, into
`proxy.exits`. It runs every `sync.everyMs` as a `queue` interval with a leader lock, so one replica
syncs. When an inventory profile exists and the `queue` module is not bound, boot fails with the key
`proxy.sync`.

1. The driver lists every page of the plan of the profile.
2. The sync upserts each exit by `(profile, external_id)` and sets `last_seen_at`.
3. A row that the list no longer holds gets `valid = false`. Its live assignments are released as
   `exit_invalid`, and the holders get a new exit at their next `assign`.
4. An empty list for a profile with valid rows changes nothing. It logs `proxy.sync.empty` at the
   error level.
5. A failed list logs `proxy.sync.failed`, tells the breaker of the profile and leaves the rows as
   they are.

`pool.sync(profile)` runs the same sync once. Gateway and mobile profiles have no list, so the sync
skips them.

## The lw proxy Commands {#lw-proxy-commands}

`lw proxy` reads the config sections `proxy`, `db` and `secrets` and opens its own database
connection. No output line holds an address or a secret:

```bash
lw proxy status
lw proxy sync --profile webshare_dc
lw proxy probe --profile iproyal
```

| Command | What it prints |
|---|---|
| `lw proxy status` | Per profile: the driver, the breaker state, the valid exits per country, the live assignments per task and the ban count. |
| `lw proxy sync [--profile <name>]` | Runs the sync once. Per profile, the outcome and the counts listed, added, changed, invalidated and released. |
| `lw proxy probe --profile <name>` | Probes one valid exit of an inventory profile, or one new session of a gateway profile, and prints the exit country. |

`lw proxy sync` exits 1 when a list failed or came back empty. `lw proxy probe` exits 1 when the
probe fails. An unknown flag or a `--profile` with no value prints the usage and exits 2.

## Env Profiles {#env-profiles}

`envProfiles(env, 'PROXY', { tasks })` of `@launchwrighthq/kernel` builds `profiles`, `tasks` and
`fallback` from env keys. The module reads no environment itself, so the config file passes the
result. These keys give the `podcasts` profiles and tasks:

```bash
PROXY_WEBSHARE_DC_DRIVER=webshare
PROXY_WEBSHARE_DC_API_KEY=...
PROXY_WEBSHARE_RE_DRIVER=webshare
PROXY_WEBSHARE_RE_API_KEY=...
PROXY_WEBSHARE_RE_PLAN_ID=10002
PROXY_IPROYAL_DRIVER=iproyal
PROXY_IPROYAL_USERNAME=...
PROXY_IPROYAL_PASSWORD=...
PROXY_TASK_FEEDS=webshare_dc|webshare_re
PROXY_TASK_CHARTS=webshare_re|iproyal
PROXY_TASK_FALLBACK=webshare_dc
```

`PROXY_<NAME>_DRIVER` declares the profile `<name>` in lower case. Each other `PROXY_<NAME>_<FIELD>`
key sets one field in camel case, so `PLAN_ID` gives `planId`. `PROXY_<NAME>_DIAL_IPV4=true` and
`PROXY_<NAME>_PROBE_IPV4=true` set `dialIpv4` and `probeIpv4`. `probeUrls` and `faultTokens` are
config only. `PROXY_TASK_<TASK>` sets the chain of a task that your code declares in `tasks`. A
task object field, such as `maxPerExit`, stays in the config file:

::: code-group

```ts [TypeScript]
import { envProfiles } from '@launchwrighthq/kernel';

const proxyEnv = envProfiles(process.env, 'PROXY', { tasks: ['feeds', 'charts', 'artwork'] });

// modules:
proxy: {
  ...proxyEnv,
  tasks: { ...proxyEnv.tasks, charts: { chain: proxyEnv.tasks['charts'] ?? 'direct', maxPerExit: 1 } },
},
```

```python [Python]
import os

from launchwright.kernel import env_profiles

proxy_env = env_profiles(os.environ, "PROXY", tasks=["feeds", "charts", "artwork"])
```

:::

The env file holds the API keys and passwords, never `launchwright.config.ts`.
[Configuration](../getting-started/configuration.md#env-profiles) gives the full grammar and its
errors.

## The Python Side {#python-extras}

The Python `ProxyPool` has the same methods with snake case keywords: `assign(holder, task, *,
country=None, subject=None, conn=None)`, `release(holder, task, *, conn=None)`,
`report(assignment, scope, *, reason, subject=None, conn=None)` and `ban(exit_id, task, *, reason,
subject=None, conn=None)`. `conn` is the SQLAlchemy `AsyncConnection` of the caller's transaction.
The dishka provider is `ProxyModuleProvider`, because `ProxyProvider` is the driver kind. It gives
the pool the kernel `EventBus`. Python reads and writes the same tables and the same breaker
keys. One case list, `fixtures/contract/pool.cases.json` of the module, holds the pool, lease, ban
and breaker rules. The `pool` contract suite runs every case in both languages, so both give the
same answers.

Python never migrates the tables and has no `proxy.sync` schedule. The TypeScript side owns both,
so run the TypeScript app or `lw proxy sync` to fill `proxy.exits`.

## Keeping Passwords Out of Logs {#keeping-passwords-out-of-logs}

The proxy password never goes into a log line or an error. `ProxyEndpoint` keeps the password in a
private field, so `JSON.stringify`, spread, `util.inspect` and the kernel logger do not show it.
The Python `Proxy` keeps it in a `SecretStr`. Use `redactedUrl()` in TypeScript or `redacted_url()`
in Python for a log line. The result looks like `http://user-1:***@203.0.113.1:8000`. `redactUrl`
and `scrub` remove passwords from any text. API keys and control tokens go only into headers.

## Testing {#testing}

The `fake` driver keeps proxies in memory and has every capability. Proxy `fake-<n>` has the exit
address `203.0.113.<n>`, and its `countries` field (default `['US', 'DE']`) sets the countries in
turn. Its `setProbe()` and `failLeases()` script failures. The pool needs a database, so the test
below runs in `tests/integration/` on the test Postgres:

```ts
import { testDb } from '@launchwrighthq/db/testing';
import { ProxyPool, proxyConfig, proxyTables } from '@launchwrighthq/proxy';
import { SealedBox } from '@launchwrighthq/secrets';
import { describe, expect, it } from 'vitest';

const t = await testDb({ driver: 'pg', tables: proxyTables });
const box = new SealedBox({ key: SealedBox.generateKey(), indexKey: SealedBox.generateKey() });

async function feedPool(): Promise<ProxyPool> {
  const config = proxyConfig.parse({ profiles: { local: { driver: 'fake' } }, tasks: { feeds: 'local' } });
  const pool = new ProxyPool(config, { db: t.db, box });
  await pool.sync();
  return pool;
}

describe('feed proxies', () => {
  it('keeps one exit for one show', async () => {
    const pool = await feedPool();

    const first = await pool.assign('show:17', 'feeds');
    const second = await pool.assign('show:17', 'feeds');

    expect(second?.exitId).toBe(first?.exitId);
  });

  it('moves a show off an exit that the feed host refused', async () => {
    const pool = await feedPool();
    const refused = await pool.assign('show:17', 'feeds', { country: 'DE' });
    await pool.report(refused!, 'SESSION', { reason: 'refused by the feed host' });

    const next = await pool.assign('show:17', 'feeds', { country: 'DE' });

    expect(next?.exitId).not.toBe(refused?.exitId);
  });
});
```

`@launchwrighthq/proxy/testing` exports `proxyContract`, the contract suite for a driver of your own,
and `FakeProxyProvider`. The Python side has `PROXY_CONTRACT` in `launchwright.proxy.testing`. The
real drivers run the contract on recorded answers, so no test calls a provider.

## Reference {#reference}

- [Module proxy](../reference/modules/proxy.md): the config keys, the env keys, the tables and the commands.
- [Driver kind proxy](../reference/drivers/proxy-proxy.md): the provider contract.
- [Configuration](../getting-started/configuration.md#env-profiles): the env grammar of `envProfiles`.
- [Secrets](../security/secrets.md): the sealed box that protects stored proxy passwords.
- [Cache](../digging-deeper/cache.md): the store that shares the breaker state.
