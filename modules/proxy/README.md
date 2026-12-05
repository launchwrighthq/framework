# proxy

Role: `shared` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

The `proxy` module gives each holder an exit for one kind of traffic. A profile is one proxy
account or plan (Webshare, DataImpulse, IPRoyal, a mobile proxy daemon). A task names a chain of
profiles. Every exit is a row of one pool, and the pool counts the load of an exit per task. A ban
keeps an exit out of one task. A circuit breaker skips a profile after a `PROVIDER` fault. The
spec is `docs/specs/archive/2026-11-16-proxy-profiles-tasks-and-pool-design.md`.

| Side | Package | Import |
|---|---|---|
| TS | `@launchwrighthq/proxy` | `import { PROXY, proxyProvider, proxyAgent } from '@launchwrighthq/proxy'` |
| Python | `launchwright-proxy` | `from launchwright.proxy import ProxyPool, ProxyModuleProvider` |

The module requires `db` and `secrets`, and `queue` when an inventory profile exists (see Sync).

## What it gives

| TS | What it does |
|---|---|
| `PROXY`, `ProxyPool` | `assign`, `release`, `report`, `ban`, `check`, `probe`, `rotate`, `sync`, `load`, `status`. |
| `Assignment` | `{ id, holder, task, profile, exitId, exit, assignedAt, expiresAt? }`. `exit` is a `ProxyEndpoint`. |
| `proxyExits`, `proxyAssignments`, `proxyBans` (`./schema`) | The pool tables. |
| `ProxyProfiles`, `ProfileFactory` | One driver object per profile. `pool.profiles.extend(driver, factory)` adds a driver kind. |
| `CircuitBreaker`, `BreakerStore`, `MemoryBreakerStore`, `CacheBreakerStore` | One breaker per profile, in the process or in a cache. |
| `proxyAgent(assignment)` | The undici dispatcher of an assignment, a lease or an endpoint. |
| `ProxyEndpoint` | One proxy. `url()` has the password, and `redactedUrl()` has `***`. |
| `nearestCountry`, `closeness`, `rankCandidates`, `taskRoute` | The pure steps of the allocator. |
| `PROXY_CLAIM_FILTER`, `ClaimFilter`, `defaultClaimFilter` | Which listed exits a holder may claim. The provider binds the default, which keeps `maxPerExit`. |
| `redactUrl`, `scrub` | Remove passwords from a text. |
| `proxyContract` (`./testing`) | The contract suite. A project driver runs it too. |

The TS proxy type is `ProxyEndpoint`, because `Proxy` is a JavaScript global. The Python type is
`Proxy`. The Python dishka provider is `ProxyModuleProvider`, because `ProxyProvider` is the
driver kind.

## Config keys

Config section `proxy`. The schema is strict, so an unknown key fails boot.

| Key | Default | Meaning |
|---|---|---|
| `profiles.<name>` | none | One profile: `driver` and the fields of that driver. |
| `tasks.<task>` | none | A chain `a\|b`, or `{ chain, required, maxPerExit, country, strictCountry }`. |
| `fallback` | none | The chain of a task without an entry. |
| `defaultCountry` | none | The target country when the caller and the task name none. |
| `cooldownMs` | `60000` | How long a profile is skipped after a `PROVIDER` fault. |
| `reasonMax` | `500` | The longest fault or ban reason that the pool stores and logs, in characters. A longer one is cut. |
| `sync.everyMs` | `1800000` | The interval of `proxy.sync`. |

```ts
proxy: {
  profiles: {
    webshare_dc: { driver: 'webshare', apiKey: env.PROXY_WEBSHARE_DC_API_KEY },
    webshare_re: { driver: 'webshare', apiKey: env.PROXY_WEBSHARE_RE_API_KEY, planId: '10001' },
    iproyal:     { driver: 'iproyal', username: env.PROXY_IPROYAL_USERNAME, password: env.PROXY_IPROYAL_PASSWORD },
  },
  tasks: {
    providers: 'webshare_dc',
    monitor: { chain: 'webshare_dc|webshare_re', maxPerExit: 10 },
    crawl:   { chain: 'webshare_re|iproyal', maxPerExit: 3, strictCountry: true },
    public_feed: 'direct',
  },
  defaultCountry: 'US',
}
```

- A profile name has lower case letters, digits and `_`. `direct` and `task` are reserved.
- Any number of profiles may use one driver. Two plans of one Webshare account are two profiles
  with the same key and another `planId`.
- Boot builds every profile. A missing or unknown field fails boot with a `BootError` that names
  the key, for example `proxy.profiles.webshare_re.apiKey`. An unknown driver names
  `proxy.profiles.<name>.driver`.
- A chain that names an unknown profile, names one profile twice or mixes `direct` with profiles
  fails boot with key `proxy.tasks.<task>` (or `proxy.fallback`).
- A number field takes a numeric string, because an env key gives a string.
- The keys `default`, `order`, `drivers` and `bindings` of the earlier model fail boot.

### Task fields

| Field | Default | Meaning |
|---|---|---|
| `chain` | required | Profiles joined by `\|`, left first. `direct` alone means no proxy. |
| `required` | `true` | No candidate throws `proxy.unavailable`. With `false`, `assign` gives `null`. |
| `maxPerExit` | none | The most live assignments of this task on one exit. `1` gives each holder its own exit. |
| `country` | `defaultCountry` | The target country when the caller passes none. |
| `strictCountry` | `false` | `true`: no nearest-country fallback. |

### Driver fields

| Driver | Fields |
|---|---|
| `webshare` | `apiKey` (required, secret), `planId`, `countries`, `scheme` (`http`), `pageSize` (`100`), `inventoryTtlMs` (`300000`), `timeoutMs`, `maxPages` (`100`), and the probe fields |
| `dataimpulse` | `login`, `password` (required, secret), `host`, `port` (`823`), `stickyPorts` (`{ from: 10000, to: 20000 }`), `countries`, `scheme`, `sessionTtlMinutes` (`120`), `dialIpv4` (`false`), and the probe fields |
| `iproyal` | `username`, `password` (required, secret, no session parameters), `host`, `port` (`12321`), `countries`, `scheme`, `sessionTtlMinutes` (`120`), `dialIpv4` (`false`), and the probe fields |
| `mobile` | `url` (required), `token` (secret), `timeoutMs` |
| `fake` | `count` (`3`), `countries` (`['US', 'DE']`) |

A gateway profile (`dataimpulse`, `iproyal`) serves every country unless `countries` limits it.

The probe fields of `webshare`, `dataimpulse` and `iproyal`:

| Field | Default | Meaning |
|---|---|---|
| `probeUrl` | `https://api.ipify.org/?format=json` | One probe target. Not together with `probeUrls`: boot fails with the key `proxy.profiles.<name>.probeUrls`. |
| `probeUrls` | `[probeUrl]` | 1 to 3 targets, asked in order through the same proxy. Every answer must give one exit. |
| `probeTimeoutMs` | `10000` | The timeout of each request. |
| `probeIpv4` | `false` | `true`: an IPv6 exit is `SESSION`, with the reason `exit <ip> is not IPv4`. |
| `faultTokens` | per driver | `{ PROVIDER?: string[], SESSION?: string[], TRANSIENT?: string[] }`. Replaces the tokens of the driver. `dataimpulse` has `{ PROVIDER: ['TRAFFIC_EXHAUSTED'] }`, the others none. |

`dialIpv4: true` makes each new lease of a gateway profile resolve the gateway host and put its
first global IPv4 address in `host`. The gateway schemes are `http` and `socks5`, so no TLS name
needs the host name.

### Env keys

`envProfiles(env, 'PROXY', { tasks })` of `@launchwrighthq/kernel` builds `profiles`, `tasks` and
`fallback` from env keys. The module `env.toml` declares these families:
`PROXY_<NAME>_DRIVER`, `PROXY_<NAME>_API_KEY`, `PROXY_<NAME>_PLAN_ID`, `PROXY_<NAME>_USERNAME`,
`PROXY_<NAME>_LOGIN`, `PROXY_<NAME>_PASSWORD`, `PROXY_<NAME>_URL`, `PROXY_<NAME>_TOKEN`,
`PROXY_<NAME>_DIAL_IPV4`, `PROXY_<NAME>_PROBE_IPV4`, `PROXY_TASK_<TASK>`, and the key
`PROXY_TASK_FALLBACK`. `probeUrls` and `faultTokens` are config only. The `ops` Webshare status driver keeps its
own `WEBSHARE_API_KEY`.

## The service

`assign(holder, task, { country?, subject? })` gives the live exit of the holder in the task, or a
new one. The steps are the same in both languages:

1. Route: `tasks.<task>`, then `fallback`, else `proxy.task.unrouted`. The chain `direct` gives `null`.
2. Keep: a live assignment stays while its exit is valid, unexpired and not banned for the task and
   subject, and while its profile is in the chain. Otherwise it is released with its reason.
3. Target country: the caller's `country`, then the task's, then `defaultCountry`. An expired
   session keeps the country of its exit.
4. Candidates: the valid, unexpired, unbanned exits of the chain under `maxPerExit`, and one new
   session per gateway or mobile profile.
5. Country first: the target country on any profile of the chain, else the nearest served country
   (haversine between country centroids, a tie to the lower ISO code), unless `strictCountry`.
6. Profile order: the leftmost profile that has a candidate.
7. Closest: by the holder's previous exit in this task, the same /24, then the same /16 (IPv6 /64,
   then /48).
8. Least loaded: the fewest live assignments of this task, then the oldest `last_seen_at`, then
   the lower id.
9. Write: the old row is released and the new one inserted in one transaction under the unique
   index. A lost race retries once, then throws `proxy.assign.race`.
10. None: `required` throws `proxy.unavailable` (a `ProxyFault`) with each profile and its reason
    in `context.attempts`. Otherwise `assign` gives `null`.

| Method | Does |
|---|---|
| `release(holder, task)` | Releases a live row as `released`. |
| `report(assignment, scope, { reason, subject? })` | See Faults. |
| `ban(exitId, task, { reason, subject? })` | Writes a ban. A ban of the whole task releases its live rows on the exit as `banned`. |
| `check(assignment)` | Passes for a closed profile, throws `proxy.provider.open` for an open one, probes a half-open one. |
| `probe(assignment)` | Probes the exit, tells the breaker, and writes `exit_ip` and `country` of a passing probe. |
| `rotate(assignment)` | A new exit address on the same endpoint. Needs the capability `rotate` (`mobile`). |
| `sync(profile?)` | See Sync. |
| `load(task)` | Live assignments per exit inside the task, with profile and country. |
| `status()` | Per profile: the breaker state, valid exits per country, live assignments per task, bans. |

The centroid table is `fixtures/geo/country-centroids.json`, and both languages read it. The npm
package and the wheel carry a copy, so an installed proxy reads its own table. A served
country outside the table is skipped for nearness, and a `proxy.geo.unknown` log line names it once
per process.

### Gateway and mobile profiles

A driver without the `inventory` capability mints a sticky session for the holder. The pool stores
it as a `proxy.exits` row: `external_id` is the session key, and `expires_at` is the session end.
An expired session gives the holder a new session in the same country. Step 7 does not rank a new
session, because its address is known only after a probe. A `mobile` profile asks `GET /pick`, and
a 503 there is no candidate for that profile.

## Tables

The physical names are `proxy_exits`, `proxy_assignments` and `proxy_bans` unless the table map
renames them. `lw db schema` and `lw db diff` read them from `@launchwrighthq/proxy/schema`.

| Table | Columns | Keys and indexes |
|---|---|---|
| `proxy.exits` | `id` (`<profile>:<external_id>`), `profile`, `driver`, `plan`, `external_id`, `scheme`, `host`, `port`, `exit_ip`, `country`, `username`, `secret`, `valid`, `expires_at`, `revision`, `last_seen_at`, `created_at`, `updated_at` | Primary key `id`. Unique `(profile, external_id)`. Index `(profile, country) WHERE valid`. |
| `proxy.assignments` | `id` (bigserial), `exit_id`, `task`, `holder`, `assigned_at`, `released_at`, `release_reason` | Unique `(task, holder) WHERE released_at IS NULL`. Index `(task, exit_id) WHERE released_at IS NULL`. Index `(task, holder, released_at DESC)`. |
| `proxy.bans` | `exit_id`, `task`, `subject` (`''` for the whole task), `reason`, `banned_at` | Primary key `(exit_id, task, subject)`. |

- `secret` holds the proxy password sealed by the `secrets` sealed box (`v1.` + AES-256-GCM). The
  AAD is `proxy.exits.secret:<id>`, so a sealed value that moves to another row does not open
  (`proxy.exit.sealed`). No column holds the plain password.
- A released assignment stays as history. Its `release_reason` is `exit_invalid`, `exit_expired`,
  `banned`, `chain_changed` or `released`.
- A ban has no end. A sync never clears it.

## Sync

`proxy.sync` runs every `sync.everyMs` as a `queue` interval with a leader lock, so one replica
syncs. Boot fails with key `proxy.sync` when an inventory profile exists and the `queue` module is
not bound.

1. For each inventory profile, the driver lists every page of its plan.
2. Each exit is upserted by `(profile, external_id)`. A changed endpoint or secret adds 1 to
   `revision`. `last_seen_at` is set.
3. A row that the list no longer holds gets `valid = false`, and its live assignments are released
   as `exit_invalid`.
4. An empty list for a profile with valid rows changes nothing and logs `proxy.sync.empty` at
   error level with the profile.
5. A failed list logs `proxy.sync.failed`, reports the fault to the breaker of the profile and
   leaves the rows as they are.

## Faults and the circuit breaker

`report(assignment, scope, { reason, subject? })` tells the pool what a caller saw.

| Scope | What the pool does |
|---|---|
| `SESSION` | Bans the exit for the task (and the subject, when given) and releases the assignment as `banned`. |
| `PROVIDER` | Opens the breaker of the profile for `cooldownMs`. New assignments skip the profile. Live assignments stay. |
| `TRANSIENT` | Nothing. |

A subject ban applies only when the caller passes the same `subject` to `assign`. The reason is at
most 500 characters, and the pool removes the exit password from it.

After `cooldownMs` an open profile is half open: one caller gets the probe, and every other caller
still skips the profile.

- The probe passes, or gives `SESSION`: the profile closes.
- The probe gives `PROVIDER`: the profile opens again for `cooldownMs`.
- The probe gives `TRANSIENT`: the next caller gets the probe.
- A probe that reports nothing for `cooldownMs` is free again.

### Shared breaker state

When the `cache` module is installed and bound, and its default driver keeps values (capability
`store`), the breaker state lives in that cache. Every process on one Redis then sees one state.
Without the `cache` module, or with the `none` driver, the state lives in the process. A deployed
environment then fails boot with `kernel.driver.local`. The `kernel.allowLocalDrivers` entry
`proxy.breaker.memory` accepts it on purpose.

- Key `proxy:breaker:<profile>` holds `{ "openedAt": <ms> }` while the profile is open or half
  open. Closing the profile removes it.
- The half-open probe is the counter `proxy:breaker:<profile>:probe:<openedAt>`, with a TTL of
  `cooldownMs`. The caller that counts 1 holds the probe. A free probe removes the counter.
- A cache outage gives a miss, so the profile reads as closed. An outage never blocks an assignment.

## The driver kind

A `ProxyProvider` has `profile`, `inventory()`, `lease(identity, { sticky, country, exclude })`,
`release(lease)` and `probe(proxy)`, and optional `plan`, `countries`, `invalidate()`, `rotate()`
and `replace()`. Every method is async on both sides. The pool calls `lease` only to mint a
session of a gateway or mobile profile.

- `name` is the driver kind. Every endpoint and lease carries `profile`, and an endpoint also
  carries `driver`.
- `probe()` never throws for a network failure. It gives
  `{ ok, fault, exitIp, country, reason, token, status }`.
- A failed call throws `ProxyFault` with `scope`.

Probe rules (the same on both sides, `fixtures/cases/shared.json`):

- A 407 from the proxy or the target, and a 401, 402 or 403 from the proxy, is `PROVIDER`.
- A 429 or a 5xx is `TRANSIENT`. Another proxy status is `SESSION`.
- An exit address that is not the expected exit is `SESSION`.
- A refused connection is `SESSION` for an inventory proxy and `PROVIDER` for a gateway or a
  daemon.
- A timeout, an answer without an address and any other error is `TRANSIENT`.
- A fault token of the profile in the body of a non-2xx answer, or in the text of a proxy error,
  sets its scope. The scopes are checked in the order `PROVIDER`, `SESSION`, `TRANSIENT`, and the
  first token that matches wins. A token counts as a whole word only.
- A fault that a token set names the token in `ProbeResult.token`. A fault of an HTTP status names
  the status in `ProbeResult.status`. A token in the body of an answer also gives the status of
  that answer; a token in the text of a proxy error gives no status. `reason` keeps its text, so
  a caller builds a public code from `token` and `status` and never parses `reason`.
- A JSON answer that names `country`, `country_code` or `countryCode` gives `ProbeResult.country`.
- A text answer of `key=value` lines, as `https://1.1.1.1/cdn-cgi/trace` gives, yields the address
  from `ip=` and the country from `loc=`. `XX` and `T1` give no country.
- With more than one target, the first failed answer ends the probe. Answers that pass must give
  one exit, else the result is `SESSION` with the reason `origins disagree: <a>, <b>`. The first
  answer that names a country gives the country. A rotating session gives a new exit per request,
  so its profile keeps one target.
- With `probeIpv4`, an IPv6 exit is `SESSION`.

## Drivers

| Driver | Source of addresses | Capabilities |
|---|---|---|
| `webshare` | Webshare REST API: `GET /v2/proxy/list/` (direct mode, every page, `plan_id`), `POST /v3/proxy/replace/` | `inventory`, `country`, `replace` |
| `dataimpulse` | Gateway `gw.dataimpulse.com`. Sticky: a free port of `stickyPorts`, user `<login>__cr.<cc>;sessttl.<min>`. Rotating: `port`. | `country` |
| `iproyal` | Gateway `geo.iproyal.com:12321`. The session is in the password: `<password>_country-<cc>_session-<key>_lifetime-<min>m`. | `country` |
| `mobile` | The control API of a mobile proxy daemon (see below). | `country`, `rotate` |
| `fake` | Memory. `setProbe()` and `failLeases()` script failures. | all |

A `webshare` probe expects the exit to be the listed proxy address. A gateway probe has no
expected exit. The probe targets are `probeUrls`, or `probeUrl` (default
`https://api.ipify.org/?format=json`), reached through the proxy. Every built-in driver takes
`probeFetch` (Python `probe_fetch`), so a project can wrap it and keep each answer under its own
policy.

### IPv4 dial address

With `dialIpv4`, a new gateway lease resolves the host with the system resolver (Python
`loop.getaddrinfo` with `AF_INET`, TS `dns.promises.lookup` with `family: 4`). Tests pass
`resolve`. The lease takes the first global unicast address in the answer order and skips the
ranges of `NON_GLOBAL_IPV4`: this network, private, shared, loopback, link-local, multicast and
reserved.

| Case | Result |
|---|---|
| No answer, or the resolver fails | `ProxyFault` `proxy.gateway.resolve`, scope `TRANSIENT`. |
| Only addresses that are not global | `ProxyFault` `proxy.gateway.resolve`, scope `PROVIDER`, so the breaker skips the profile. |
| A held sticky lease | Keeps its address until it ends. |

The proxy id and the session in the credentials do not change.

### Mobile control API

A mobile proxy daemon implements this HTTP API. The `mobile` driver is its client. When `token`
is set, every request sends `Authorization: Bearer <token>`.

| Request | Answer |
|---|---|
| `GET /pick?identity=<id>&sticky=1\|0[&country=<CC>][&exclude=<id>,<id>]` | `200` and an endpoint. `503` when no modem is up. |
| `POST /rotate` with `{"id": "<endpoint id>"}` | `200` and the endpoint with its new `exitIp`. |
| `GET /status?id=<endpoint id>` | `200` and `{"id", "state": "up" \| "rotating" \| "down", "exitIp"?}`. |

An endpoint is `{"id", "scheme": "http" | "https" | "socks5", "host", "port", "username"?,
"password"?, "country"?, "exitIp"?}`. The `id` stays the same after a rotation.

The driver maps the answers to scopes. `state: "down"`, a 401, a 402, a 403 and a refused
connection are `PROVIDER`. `state: "rotating"`, a 503 and a timeout are `TRANSIENT`. A 404 is
`SESSION`.

## Secrets in logs

The proxy password never goes into a log line or an error. `ProxyEndpoint` keeps the password in
a private field, so `JSON.stringify`, spread, `util.inspect` and the kernel logger do not show
it. The Python `Proxy` keeps it in a `SecretStr`. Logs and errors use the redacted URL, for
example `http://user:***@198.51.100.11:6001`. API keys and control tokens go only into headers.

## CLI

| Command | Prints |
|---|---|
| `lw proxy status` | Per profile: the driver, the breaker state, valid exits per country, live assignments per task and the ban count. No address and no secret. |
| `lw proxy sync [--profile <name>]` | Runs the sync once and prints, per profile, the outcome and the counts. Exit 1 when a list failed or was empty. |
| `lw proxy probe --profile <name>` | Probes one valid exit of an inventory profile, or one new session of a gateway profile, and prints the exit country. |

The command reads the config sections `proxy`, `db` and `secrets` and opens its own database
connection.

## Example

```ts
import { PROXY, proxyAgent } from '@launchwrighthq/proxy';
import { fetch } from 'undici';

const pool = app.get(PROXY);
const exit = await pool.assign('tenant:42', 'monitor', { country: 'DE' });
if (exit !== null) {
  const res = await fetch('https://example.com/', { dispatcher: proxyAgent(exit) });
  if (res.status === 403) await pool.report(exit, 'SESSION', { reason: 'refused by the service' });
}
```

## Tests

```bash
pnpm lw-test modules/proxy
```

- `fixtures/contract/pool.cases.json` is the one case list of the pool, lease, ban and breaker
  rules. Both languages run every case and must give the same answers. `input.rule` picks the
  code under test. The contract suites (`tests/contract/pool.test.mts`, `tests/contract/test_pool.py`)
  run the closeness, nearest-country, rank, lease option, pick, lease book and breaker cases. The
  allocator integration tests run the `assign` cases, with the bans, on the test Postgres.
- `fixtures/cases/shared.json` holds the probe rules, the probe cases with one or more targets,
  the non-global IPv4 ranges with the dial-address cases and the URL cases.
- `fixtures/routes/gateway.json` holds the DataImpulse `TRAFFIC_EXHAUSTED` answer and the resolver
  answers of the dial-address tests.
- `fixtures/schema/pool-snapshot.json` is the snapshot of the pool tables. A TS test checks it
  against the schema.
- The real drivers run on recorded answers in `fixtures/routes/`. `webshare-plans.json` holds two
  profiles on one key with two `plan_id` lists. No test calls a provider.
- The contract case names are in `fixtures/contract/proxy.cases.json`.

## Links

- Reference: [proxy](../../docs/site/reference/modules/proxy.md).
- Guide: [Proxies](../../docs/site/ai/proxies.md).
