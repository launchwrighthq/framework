# webhooks

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)). Python has the verify surface that checks an inbound signature: `verify_inbound` and its verifiers.

`@launchwrighthq/webhooks` sends signed webhooks to the endpoints of a tenant and checks the
webhooks that a project receives. Outbound delivery goes through the queue, `safeFetch` and a
delivery log. Inbound checks use the raw body bytes and `safeEqual`. Spec sections 2.11.3
(`webhooks` row) and 2.22 describe it. The module has a TS side and a Python side. The Python side
checks the signature of an inbound webhook (see Python). Signing, delivery and receipt dedupe stay
TS.

## What it gives

| Part | Exports |
|---|---|
| Service | token `WEBHOOKS`, `WebhookService`, `WebhookDeps`, `Endpoint`, `EndpointInput`, `Delivery`, `DeliveryFilter`, `PageInput`, `Paged`, `OutboundEvent`, `TestResult`, `matchesEvent`, `secretAad`, `EVENT_NAME`, `EVENT_PATTERN`, `PayloadResolver`, `ResolveContext`, `DeliveryGate` |
| Outside world | token `WEBHOOKS_IO`, `WebhookIo`, `defaultWebhookIo` |
| Job | `deliverJob`, `DELIVER_JOB` (`webhooks.deliver`) |
| Signing | `signLw(secret, t, deliveryId, body)`, `lwSignatureHeader(secret, t, deliveryId, body)`, `generateSecret`, `SIGNATURE_HEADER`, `SIGNATURE_VERSION`, `EVENT_HEADER`, `DELIVERY_HEADER`, `DELIVERY_ID`, `SECRET_PREFIX` |
| One attempt | `attemptDelivery`, `outcomeOf`, `parseRetryAfter`, `RETRY_AFTER_CAP_MS`, `USER_AGENT` |
| URL check | `checkEndpointUrl`, `endpointUrlShape`, `MAX_URL_LENGTH` |
| Inbound | `verifyInbound`, `receiveInbound`, `lwSignature`, `hmacSha256`, `hmacSha256Hex`, `standardWebhooks`, `InboundVerifier`, `dedupeInbound` (from `queue`) |
| Tables | `endpoints`, `deliveries` (also from `@launchwrighthq/webhooks/schema`) |
| Events | `endpointFailing` (`webhooks.endpoint_failing`), `endpointCreated`, `endpointUpdated`, `endpointDeleted`, `secretRotated` (`contracts/events/webhooks.json`). The endpoint events go through the kernel event bus in the transaction of the change and never hold the secret. The outbox row commits with the change, and an in-process handler runs after the commit. |
| Provider | `webhooksProvider` (requires `db`, `queue`, `secrets`, `rbac`), config schema `webhooksConfig` |
| Leaves | `webhooksPermissions`: `webhooks.read`, `webhooks.write` |
| Testing | `@launchwrighthq/webhooks/testing`: `webhooksTables`, `createWebhookTables(db)`, `recordingFetch(answer)` |
| Console | `@launchwrighthq/webhooks/console`: `webhooksConsole` (see Console) |

## Outbound

### Endpoints

Each call takes the acting `Actor` and works in `actor.tenantId`. A read needs `webhooks.read`, a
change needs `webhooks.write`. A missing leaf throws `webhooks.forbidden`.

| Method | What it does |
|---|---|
| `createEndpoint(actor, { url, events, description?, active?, secret? })` | Checks the URL, makes a signing secret (`webhooks.secretPrefix` and 32 random bytes), and stores it sealed. Returns `{ endpoint, secret }`. The secret is shown once. `secret` gives the key of the receiver instead: 32 to 256 printable ASCII characters without a space, else `webhooks.endpoint.invalid`. |
| `updateEndpoint(actor, id, patch)` | Changes `url`, `events`, `description` or `active`. A new URL passes the check again. `disabledReason` (1 to 64 characters) goes with `active: false` and sets `disabled_at` and `disabled_reason`, for example `account`. A null `disabledReason` sets `disabled_at` and no reason, for an endpoint that its owner turns off. Without `active: false` it throws `webhooks.endpoint.invalid`. |
| `deleteEndpoint(actor, id)` | Removes the endpoint and its delivery log. |
| `rotateSecret(actor, id, { secret? })` | Makes a new secret, or takes `secret` with the rules of `createEndpoint`, and returns it. The old one stops working at once. |
| `listEndpoints(actor)`, `getEndpoint(actor, id)` | The endpoints of the tenant. The sealed secret is never in the result. |
| `listDeliveries(actor, { endpointId?, status?, limit?, offset? })` | The delivery log, newest first. `limit` is 1 to 200, default 50. |
| `pageEndpoints(actor, { limit?, offset? })` | One page of the endpoints, newest first, as `{ rows, total }`. The paging rules of `listDeliveries` apply. |
| `pageDeliveries(actor, { endpointId?, status?, limit?, offset? })` | One page of the delivery log, newest first, as `{ rows, total }`. `total` counts every delivery that matches the filter. |
| `resend(actor, deliveryId)` | Sends a `delivered` or `failed` delivery again (see Resend). |

`events` holds event names (`order.paid`), prefix patterns (`order.*`) or `*`. An event name is
dotted snake case.

### URL check

At create and at update, the URL must:

- use `https:`. With `webhooks.allowHttp` (a development flag), `http:` is also allowed.
- have no user name and no password.
- have a host that resolves, and every address of the host must be public. A loopback, private,
  link-local, CGNAT or reserved address is refused, also with `allowHttp`.

A refusal throws `webhooks.url.invalid` with `context.reason`: `parse`, `scheme`, `credentials`,
`host`, `unresolved` or `private`. The message names the host, never the path, because a path can
hold a token. Each attempt goes through `safeFetch`, which checks the address again and connects to
the address it checked. So a DNS change after the check cannot point a delivery into a private
network. The module never passes `allowPrivate`.

### Sending

| Method | What it does |
|---|---|
| `publish(eventName, payload, tenantId, { id?, tx?, owner? })` | One delivery for each active endpoint of the tenant whose filter takes the event and whose owner is `owner` (no owner: the endpoints without an owner). Returns the delivery ids. |
| `prune()` | Deletes the delivered rows of every tenant older than `webhooks.retentionDays`. The job `webhooks.prune` calls it on `webhooks.pruneCron`. |
| `send(endpointId, { name, payload, tenantId, id? }, { tx? })` | One delivery for one endpoint, whatever its filter. Throws `webhooks.endpoint.inactive` for an endpoint that is turned off. |
| `resolver(eventName, resolve)` | Builds the body of each attempt of that event from a stored reference (see Payload resolvers). |
| `gate(check)` | Asks the project at each attempt whether the endpoint may get it (see Held attempts). |
| `test(endpointId, { name, payload, tenantId, id? }, { record? })` | Sends one attempt now and returns `{ status, ok, deliveryId }` (see Test sends). |

`publish` and `send` insert the delivery rows and dispatch the `webhooks.deliver` jobs in one transaction.
Pass `tx` to commit them with the state change of the caller: when that transaction
rolls back, no delivery exists. With `id`, a second publish of the same event id queues nothing
for an endpoint that already has it (unique `endpoint_id, event_id`).

Without a payload resolver, the body of every attempt is the same text:

```json
{"id":"<event id>","type":"order.paid","created_at":"2026-11-11T12:00:00.000Z","data":{...}}
```

Each attempt is a `POST` with these headers:

| Header | Value |
|---|---|
| `Lw-Signature` | `t=<unix seconds>,v2=<hex HMAC-SHA256 of "<t>.<delivery id>.<body>">`. The key is the secret as UTF-8. |
| `Lw-Event` | The event name. |
| `Lw-Delivery` | The delivery id (`DELIVERY_ID`: 1 to 128 letters, digits, `_` or `-`). Retries and a resend send the same id. The signature covers it, so a receiver dedupes on it. |
| `Content-Type`, `User-Agent` | `application/json`, `Launchwright-Webhooks/1`. |

`webhooks.signer` changes the wire format for a project that keeps an older contract. `header`,
`eventHeader`, `deliveryHeader` and `userAgent` rename the headers. `version` names the entry of the
signature header. `content: 't.body'` signs `<t>.<body>` without the delivery id. `envelope` names
each body field in the order `id`, `type`, `delivery`, `createdAt`, `data`; null leaves a field out,
and `delivery` adds the delivery id. A null `data` puts the fields of the payload at the root, before
the envelope fields: `{ ...payload, event, delivery }`. An envelope field wins over a payload field
of the same name. A payload that is not a plain object then throws `webhooks.event.payload`, and
null or undefined gives no field. With every envelope field null, the body is the payload object
alone, and only `eventHeader` names the event. `signerHeader(signer, secret, t, deliveryId, body)` gives the
header value. This config gives the body `{"event","delivery","report"}` with
`Example-Signature: t=<t>,v1=<hex HMAC of "<t>.<body>">`:

```ts
webhooks: {
  signer: {
    header: 'Example-Signature', version: 'v1', content: 't.body',
    eventHeader: 'Example-Event', deliveryHeader: 'Example-Delivery', userAgent: 'example-webhook/1',
    envelope: { id: null, type: 'event', delivery: 'delivery', createdAt: null, data: 'report' },
  },
}
```

### Owners

`createEndpoint(actor, { ..., owner: { kind, id } })` gives an endpoint an owner inside its tenant,
for example an account or an API key. `kind` and `id` are 1 to 128 letters, digits, `_`, `.`, `:`
or `-`. `publish(..., { owner })` reaches only the endpoints of that owner, and `publish` without
`owner` reaches only the endpoints without one. So one owner never gets the events of another in a
shared tenant. `listEndpoints(actor, { owner })` lists the endpoints of one owner.

### Attempts and retries

- Each attempt is one `webhooks.deliver` job (payload `{ deliveryId, attempt }`, tenant job).
- The timeout is `webhooks.timeoutMs` (10 s). A redirect is not followed.
- A 2xx answer is `delivered`.
- No answer (network error, timeout, DNS failure), 408, 425, 429 and 5xx are retried. The next
  attempt waits for the `Retry-After` of the answer, in seconds or as an HTTP date, cut to 24 hours.
  Without it, the wait is `min(maxMs, baseMs * 2^(attempt - 1)) * random(0.5, 1.0)` from
  `webhooks.backoff`.
- A redirect, any other 4xx, an address that `safeFetch` refuses, and a secret that does not open
  stop the delivery at once (`failed`). With `webhooks.retry.on: 'any'`, they retry as the others
  do, so only a `disableOn` status stops a delivery before its last attempt.
- After `webhooks.maxAttempts` (8) attempts, the delivery is `failed`.
- `webhooks.retry.scheduleMs` replaces the backoff with a fixed list. Attempt n is due
  `scheduleMs[n - 1]` milliseconds after the delivery is created or resent, also when an attempt ran
  late. The length of the list replaces `maxAttempts`, and `Retry-After` is ignored. For example,
  `[0, 60_000, 300_000]` gives 3 attempts: at once, after 1 minute and after 5 minutes.
- A status in `webhooks.disableOn` (for example `[410]`) fails the delivery at once and turns the
  endpoint off: `active = false`, `disabled_at`, `disabled_reason = 'status_<code>'`.
- With `webhooks.autoDisable`, a delivery that fails its last attempt turns the endpoint off with
  `disabled_reason = 'failures'`. An `updateEndpoint` with `active: true` clears both columns.
- `webhooks.disableReasons` renames a reason of the service, for example
  `{ status_410: 'gone' }`. A key is `failures` or `status_<code>`, and a reason not in the map
  keeps its name.
- A failed HTTP attempt does not throw. The service records it and dispatches the next job with
  `runAt`, in one transaction. So the queue driver must have the `delay` capability; the queue
  provider fails boot with `queue.capability` when it does not. The queue retries the job itself
  only when the service throws, for example when the database does not answer. Then an attempt can
  be sent twice, so receivers dedupe on `Lw-Delivery`.
- Each outcome is a compare-and-set on `attempt` and `status`. A stale or second job changes
  nothing.

### Payload resolvers

A project that keeps no event content at rest registers a resolver for the event. A delivery of
that event stores the `payload` of `publish` or `send` as its reference (`ref`) and a null `body`.
Each attempt calls the resolver and sends and signs the body that it gives, in the envelope of
`webhooks.signer`. `created_at` of the body is the time of the publish.

```ts
app.get(WEBHOOKS).resolver('report.ready', async (ref, { tenantId, deliveryId }) => {
  return reports.find(tenantId, (ref as { reportId: string }).reportId); // null when it is gone
});
await app.get(WEBHOOKS).publish('report.ready', { reportId }, tenantId, { owner });
```

- A null or undefined result ends the delivery: `failed`, `error` is
  `webhooks.source.gone: the resolver found no source`. No retry follows, and the failure count of
  the endpoint does not change.
- A resolver that throws holds the attempt for `webhooks.holdMs` (see Held attempts). The log gets
  the error, and `error` of the row is `webhooks.resolver.failed: the resolver threw`.
- Register each resolver at boot, on every replica. A second resolver for one event throws
  `webhooks.resolver.duplicate`. A delivery with a null body and no resolver throws
  `webhooks.resolver.missing`.
- An event without a resolver keeps the stored body.

### Held attempts

An attempt for an endpoint that is turned off ends the delivery as `failed` by default
(`webhooks.inactive: 'fail'`). With `inactive: 'hold'`, the attempt waits: the same attempt runs
again after `webhooks.holdMs` (60 s), until the endpoint is on again. A held attempt keeps its
attempt count, its due time and the failure count of the endpoint, so `retry.scheduleMs` still
counts from the creation. `error` of the row says why it waits.

`gate(check)` adds a check of the project before each attempt. `check(endpoint, { tenantId,
deliveryId, event })` gives true to send. False counts as an endpoint that is off, for example while
the account of the owner is suspended. A gate or a resolver that throws holds the attempt, whatever
`inactive` says. Register the gate at boot, on every replica. A second gate throws
`webhooks.gate.duplicate`.

```ts
app.get(WEBHOOKS).gate(async (endpoint, { tenantId }) => accounts.isActive(tenantId, endpoint.ownerId));
```

Each held delivery runs one job every `holdMs`. Delete the endpoint to stop them.

### Test sends

`test(endpointId, event, { record })` sends one attempt now and returns
`{ status, ok, deliveryId }`. `status` is the HTTP status of the answer, or null when no answer
came, and `ok` is true for a 2xx. It sends also to an endpoint that is off. No retry follows, the
failure count does not change, `disableOn` does not apply, and a payload resolver does not run: the
body holds `payload` in the envelope of `webhooks.signer`. With `record: true`, the attempt is a
`delivered` or `failed` row of the delivery log with `attempt = 1`, and it gets no job. A recorded
event `id` that the endpoint has throws `webhooks.event.duplicate` before the send.

### One attempt without the service

`attemptDelivery(fetch, request, now)` sends one attempt for a module with its own delivery table.
`signer: null` sends a request with no signature, event or delivery header, for a receiver that takes
a plain postback. It ignores `secret`. With `method: 'GET'`, the values go in the query of `url`. An
endpoint of the service always sends a signed `POST`.

### Failing endpoints

Each failed attempt adds 1 to `consecutive_failures`, and a delivered attempt sets it to 0. When it
reaches `webhooks.failingAfter` (5), the endpoint gets `failing = true` and `failing_since`, and the
event `webhooks.endpoint_failing` (`{ endpointId, tenantId, consecutiveFailures }`) goes to the
outbox in the same transaction. Listen with `outbox.on(endpointFailing, fn)`. A failing endpoint
still gets deliveries. A delivered attempt clears the mark.

### Resend

`resend(actor, deliveryId)` sets the delivery back to `pending` with `attempt = 0` and dispatches
attempt 1. The id and the body stay the same, and it gets a full set of attempts. It throws
`webhooks.resend.pending` while the delivery is `pending`, and `webhooks.endpoint.inactive` when
the endpoint is turned off.

## Console

`@launchwrighthq/webhooks/console` gives the extension `webhooksConsole` and the wire types
`EndpointView`, `EndpointPageView`, `CreatedEndpointView`, `RotatedSecretView`, `DeliveryView` and
`DeliveryPageView` (each with its zod `...Schema`). The leaves come from `webhooksProvider`, so the
extension adds no leaf.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.webhooks.endpoints.list` | GET | `/v1/console/webhooks` | `webhooks.read` |
| `console.webhooks.endpoints.create` | POST | `/v1/console/webhooks` | `webhooks.write` |
| `console.webhooks.endpoints.get` | GET | `/v1/console/webhooks/:id` | `webhooks.read` |
| `console.webhooks.endpoints.update` | POST | `/v1/console/webhooks/:id` | `webhooks.write` |
| `console.webhooks.endpoints.delete` | POST | `/v1/console/webhooks/:id/delete` | `webhooks.write` |
| `console.webhooks.endpoints.rotate` | POST | `/v1/console/webhooks/:id/rotate` | `webhooks.write` |
| `console.webhooks.deliveries.list` | GET | `/v1/console/webhooks/:id/deliveries` | `webhooks.read` |
| `console.webhooks.deliveries.resend` | POST | `/v1/console/webhooks/deliveries/:id/resend` | `webhooks.write` |

The lists give `{ rows, total }`, newest first, with `page` and `pageSize` (default 25, max 200).
The delivery list also takes `status`, and it answers 404 for an endpoint of another tenant. No
answer holds the sealed secret, and a delivery has no `body`. Create gives
`{ endpoint, secret }` and rotate gives `{ id, secret }`. The console shows that secret once.

Each write writes an audit row: `webhooks.endpoint.create`, `.update`, `.delete`, `.rotate` (entity
`webhooks.endpoint`) and `webhooks.delivery.resend` (entity `webhooks.delivery`). Update and delete
keep the endpoint before the write. The audit log redacts the `secret` key. A refusal answers with
its code: 400 for `webhooks.url.invalid` and `webhooks.endpoint.invalid`, 404 for
`webhooks.endpoint.not-found` and `webhooks.delivery.not-found`, 409 for `webhooks.resend.pending`
and `webhooks.endpoint.inactive`.

```ts
consoleRoutes(app, { extensions: [webhooksConsole] });
```

## Inbound

`verifyInbound(rawBody, headers, verifier, { now? })` checks a body and returns
`{ id, timestamp, dedupeKey, body, text(), json() }`. `rawBody` must be the raw request bytes as a
`Uint8Array`. A body that was parsed and serialised again has other bytes and fails. A string or an
object throws `webhooks.inbound.body`. Every compare uses `safeEqual`.

| Verifier | Headers | Signed content | Tolerance | `id` | `dedupeKey` |
|---|---|---|---|---|---|
| `lwSignature(secret, toleranceSec = 300)` | `Lw-Signature`, `Lw-Delivery` | `<t>.<Lw-Delivery>.<body>`, hex, entry `v2` | yes | `Lw-Delivery` | `Lw-Delivery` (signed) |
| `hmacSha256Hex(header, secret, { idHeader? })` | the named header, `sha256=` prefix optional | `<body>`, hex | none (no signed time) | the `idHeader` value, a label only | `sha256:<hex SHA-256 of the signature>` |
| `hmacSha256(header, secret, { encoding?, idHeader? })` | the named header, `sha256=` prefix optional | `<body>`, `encoding` `hex` (default) or `base64` | none (no signed time) | the `idHeader` value, a label only | `sha256:<hex SHA-256 of the signature>` |
| `standardWebhooks(secret, toleranceSec = 300)` | `webhook-id`, `webhook-timestamp`, `webhook-signature` (or `svix-*`) | `<id>.<timestamp>.<body>`, base64, key from `whsec_<base64>` | yes | `webhook-id` | `webhook-id` (signed) |

A failure throws `webhooks.inbound.header`, `webhooks.inbound.timestamp` or
`webhooks.inbound.signature`. The error never holds a secret or a signature value.
`hmacSha256` is `hmacSha256Hex` with a choice of encoding. A `base64` signature is standard base64
with its padding, compared as it is. `hmacSha256` throws `webhooks.inbound.secret` for an empty
secret, with which anyone can sign. `hmacSha256Hex` takes an empty secret, as before. A project can
write its own `InboundVerifier` (`{ name, verify({ body, headers, nowSec }) }`). It returns
`dedupeKey` only for a value that its signature covers.

`receiveInbound(db, source, rawBody, headers, verifier)` runs `verifyInbound`, then
`dedupeInbound(db, source, dedupeKey)` of the `queue` module. It returns the verified body with
`duplicate: true` when the key was seen before. It throws `webhooks.inbound.id` when the verifier
gives no dedupe key. Pass the transaction of the handler as `db`, so a rolled-back handler does not
mark the key.

### Replays

The dedupe key is always a value that the signature covers. An attacker can capture a signed
request and send it again with another id header inside the tolerance window. With
`lwSignature` and `standardWebhooks`, the changed id fails the signature check. With
`hmacSha256Hex`, the key comes from the signature, which the body fixes, so the replay is a
duplicate. One consequence: a sender of the `hmacSha256Hex` kind that sends the same body twice gets
the second one marked as a duplicate.

The `v1` entry of `Lw-Signature` signed `<t>.<body>` and no delivery id. A receiver refuses a header
with only `v1` entries with `webhooks.inbound.header`. A sender on `v1` must move to `v2`. Both
sides of a pair run the same module version, so upgrade the receiver and the sender together.

## Python

`launchwright-webhooks` (import `launchwright.webhooks`) is the verify surface of webhooks: the
check of an inbound signature on the raw body. It uses the same schemes, header names and error
codes as the TS side. Each compare uses `safe_equal`. A FastAPI worker that receives a webhook
needs no copied check code.

| Part | Names |
|---|---|
| Check | `verify_inbound(raw_body, headers, verifier, now=, clock=)` gives a `VerifiedInbound` with `id`, `timestamp`, `body`, `dedupe_key`, `text()` and `json()` |
| Schemes | `lw_signature(secret, tolerance_sec=)`, `hmac_sha256(header, secret, encoding=, id_header=)`, `hmac_sha256_hex(header, secret, id_header=)`, `standard_webhooks(secret, tolerance_sec=)`, `DEFAULT_TOLERANCE_SEC` (300) |
| Own scheme | `InboundVerifier`, `FunctionVerifier(name, check)`, `Verified`, `Refused`, `VerifyOutcome`, `VerifyFailure` |

`raw_body` is `bytes` (`await request.body()`). A `str` or a parsed object raises
`webhooks.inbound.body`. `now` is a `datetime` or Unix seconds. A failed check raises
`webhooks.inbound.header`, `webhooks.inbound.timestamp` or `webhooks.inbound.signature`.

Python has no receipt table. To drop a replay, the handler records `dedupe_key` in a table of its
own module, in the transaction of the handler. `dedupe_key` is a value that the signature covers
(see Replays).

```python
from fastapi import Request
from launchwright.webhooks import lw_signature, verify_inbound

async def partner_hook(request: Request) -> None:
    hook = verify_inbound(await request.body(), request.headers, lw_signature(partner_secret))
    await handle(hook.dedupe_key, hook.json())
```

The cases in `fixtures/signatures/vectors.json` run in both languages. The test
`py/tests/integration/test_cross_language.py` signs in TS and checks in Python.

## Tables

| Table (key) | Columns |
|---|---|
| `webhooks_endpoints` (`webhooks.endpoints`) | `id`, `tenant_id`, `url`, `events` (jsonb), `description`, `secret` (sealed with AAD `webhooks.endpoints.secret:<id>`), `active`, `failing`, `consecutive_failures`, `failing_since`, `created_by`, `owner_kind`, `owner_id`, `disabled_at`, `disabled_reason`, `created_at`, `updated_at` |
| `webhooks_deliveries` (`webhooks.deliveries`) | `id`, `tenant_id`, `endpoint_id` (cascade), `event_id`, `event`, `body` (null with a payload resolver), `ref` (jsonb, the reference of a payload resolver), `attempt`, `status` (`pending`, `delivered`, `failed`), `response_code`, `duration_ms`, `error`, `next_attempt_at`, `last_attempt_at`, `delivered_at`, `created_at`, `updated_at` |

Both tables are tenant-scoped, and each query goes through `scopedQuery`. `error` is a short
summary such as `HTTP 503 from hooks.example` or `network: ECONNREFUSED calling hooks.example`. It
names the host, never the path or the query.

## Config keys

Section `webhooks`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `maxAttempts` | integer 1 to 50 | `8` | The attempts of one delivery. |
| `failingAfter` | integer | `5` | The failed attempts in a row that mark an endpoint `failing`. |
| `timeoutMs` | integer 100 to 60000 | `10000` | The timeout of one attempt. |
| `retryAfterCapMs` | integer | `86400000` | The longest wait that a `Retry-After` header can ask for. A longer wait is cut to it. |
| `defaultLimit` | integer | `50` | The page of a list call that names no limit. |
| `backoff.baseMs`, `backoff.maxMs` | integer | `30000`, `21600000` | The retry delay without `Retry-After`. |
| `allowHttp` | boolean | `false` | A development flag: allows `http:` endpoint URLs. |
| `retentionDays` | integer | `30` | `webhooks.prune` deletes delivered rows older than this. |
| `pruneCron` | cron | `23 * * * *` | The schedule of `webhooks.prune`, in UTC. A bad cron fails boot with `webhooks.pruneCron`. |
| `disableOn` | HTTP statuses | `[]` | A status that turns the endpoint off at once, for example `[410]`. |
| `autoDisable` | boolean | `false` | Turns the endpoint off when a delivery fails its last attempt. |
| `disableReasons` | map | `{}` | The name that `disabled_reason` gets for a reason of the service (`failures`, `status_<code>`). |
| `retry.scheduleMs` | list of integers | none | The due time of each attempt after the creation or the resend. Replaces `maxAttempts`, `backoff` and `Retry-After`. |
| `retry.on` | `transient` or `any` | `transient` | Which failed attempts retry: no answer, 408, 425, 429 and 5xx, or every failure. |
| `signer` | object | the `Lw-*` format | The headers, the signed content and the body envelope of each attempt. |
| `secretPrefix` | 1 to 32 letters, digits, `_` or `-` | `lwsec_` | The prefix of each signing secret that `createEndpoint` and `rotateSecret` make. |
| `inactive` | `fail` or `hold` | `fail` | What an attempt does for an endpoint that is off or that the gate refuses: end the delivery, or wait `holdMs`. |
| `holdMs` | integer 1000 to 86400000 | `60000` | The wait of a held attempt. |

The module needs `secrets.sealed.key` and `secrets.sealed.indexKey`, because it stores each signing
secret sealed. Without them, `app.boot()` fails with `BootError('webhooks.sealed')` that names
`secrets.sealed.key` and the env file. A bad key of section `webhooks` fails `createApp` with
`BootError` that names the key, for example `webhooks.maxAttempts`.

## Drivers

The module has no driver kind. `WEBHOOKS_IO` holds `fetch` (`safeFetch`), the DNS `lookup` of the
URL check, `now()` and `random()`. A test binds its own in a provider that requires `webhooks`.

## Example

```ts
import { DB } from '@launchwrighthq/db';
import { routes } from '@launchwrighthq/http';
import { lwSignature, receiveInbound, WEBHOOKS } from '@launchwrighthq/webhooks';

// The console: an admin adds an endpoint. Show `secret` once.
const { endpoint, secret } = await app.get(WEBHOOKS).createEndpoint(actor, {
  url: 'https://partner.example.com/hooks',
  events: ['order.*'],
});

// The domain: the deliveries commit with the order.
await db.transaction(async (tx) => {
  await orders.markPaid(tx, orderId);
  await app.get(WEBHOOKS).publish('order.paid', { orderId }, tenantId, { tx });
});

// The receiver side, for example in another Launchwright project.
export default routes((r) => {
  r.post('/hooks/partner', async ({ ctx }) => {
    const raw = new Uint8Array(await ctx.req.arrayBuffer());
    return ctx.get(DB).transaction(async (tx) => {
      const hook = await receiveInbound(tx, 'partner', raw, ctx.req.headers, lwSignature(partnerSecret));
      if (hook.duplicate) return undefined;
      await handle(tx, hook.json());
      return undefined;
    });
  });
});
```

## User data

`webhooks_endpoints` holds ids in `created_by` and `owner_id`, and no personal column. The URL
and the description are the ones that an operator typed for the endpoint.

## Tests

```bash
pnpm --filter @launchwrighthq/webhooks test
pnpm lw-test webhooks
```

The tests run on PGlite with the `postgres` queue driver, the real `RbacStore` and a real
`SealedBox`. `recordingFetch` stands in for the network. One group sends through `createSafeFetch`
to an HTTP server on `127.0.0.1` that plays a public host. No test calls a live service.

## Links

- Reference: [webhooks](../../docs/site/reference/modules/webhooks.md).
- Guide: [Webhooks](../../docs/site/digging-deeper/webhooks.md).
