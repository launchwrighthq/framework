---
title: Webhooks
sources:
  - modules/webhooks/README.md
  - modules/webhooks/module.toml
  - modules/webhooks/ts/src/config.mts
  - modules/webhooks/ts/src/tokens.mts
  - modules/webhooks/ts/src/events.mts
  - modules/webhooks/ts/src/provider.mts
  - modules/webhooks/ts/src/schema.mts
  - modules/webhooks/ts/src/jobs/deliver.job.mts
  - modules/webhooks/ts/src/services/webhooks.mts
  - modules/webhooks/ts/src/services/attempt.mts
  - modules/webhooks/ts/src/services/signature.mts
  - modules/webhooks/ts/src/services/inbound.mts
  - modules/webhooks/ts/src/services/url.mts
  - modules/webhooks/ts/src/services/resolvers.mts
  - modules/webhooks/ts/src/console/index.mts
  - modules/webhooks/ts/src/testing/index.mts
  - modules/webhooks/py/src/launchwright/webhooks/__init__.py
  - modules/webhooks/py/src/launchwright/webhooks/services/inbound.py
synced:
  commit: 2f1370342
  hash: sha256:27ef043116e2c87da29dbe6ae7eb29af9decef8c7cda20bca8ce4e6bf5866aa9
---

# Webhooks

- [Introduction](#introduction)
- [Adding the Module](#adding-the-module)
- [Configuration](#configuration)
- [Endpoints](#endpoints)
  - [Creating an Endpoint](#creating-an-endpoint)
  - [The URL Check](#the-url-check)
  - [Endpoint Owners](#endpoint-owners)
- [Sending Events](#sending-events)
  - [Signatures](#signatures)
  - [Attempts and Retries](#attempts-and-retries)
  - [Payload Resolvers](#payload-resolvers)
  - [Held Attempts](#held-attempts)
  - [Test Sends](#test-sends)
  - [Failing Endpoints](#failing-endpoints)
  - [Resending a Delivery](#resending-a-delivery)
  - [One Attempt from Another Module](#one-attempt)
- [Receiving Webhooks](#receiving-webhooks)
  - [Verifiers](#verifiers)
  - [Duplicates and Replays](#duplicates-and-replays)
- [Console Pages](#console-pages)
- [Webhooks in Python](#webhooks-in-python)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `webhooks` module sends signed webhooks to the endpoints of a tenant, and checks the webhooks
that your project receives. Outbound delivery goes through the queue, a guarded `fetch` and a
delivery log. Inbound checks use the raw body bytes and a constant time compare. This page lets
partners of the `podcasts` project subscribe to the event `episode.published`, and receives the
events of a hosting provider. The module has the role `ts`: TypeScript holds every feature. The
Python package is a verify surface that checks the signature of an inbound webhook.

## Adding the Module {#adding-the-module}

```bash
lw add webhooks
```

The module requires `kernel`, `db`, `queue`, `http`, `secrets` and `rbac`. It stores each signing
secret sealed, so the `secrets` module needs `secrets.sealed.key` and `secrets.sealed.indexKey`.
Without them, `app.boot()` fails with `BootError('webhooks.sealed')`. The module adds the
permissions `webhooks.read` and `webhooks.write`, the jobs `webhooks.deliver` and `webhooks.prune`,
and the tables `webhooks_endpoints` and `webhooks_deliveries`.

## Configuration {#configuration}

The config section is `webhooks`. The `podcasts` project stops a delivery after five tries and
turns off an endpoint that answers 410:

```ts
import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  name: 'podcasts',
  modules: {
    // ...
    webhooks: { maxAttempts: 5, disableOn: [410] },
  },
});
```

| Key | Default | What it does |
|---|---|---|
| `maxAttempts` | `8` | The attempts of one delivery (1 to 50). |
| `failingAfter` | `5` | The failed attempts in a row that mark an endpoint `failing`. |
| `timeoutMs` | `10000` | The timeout of one attempt (100 to 60000). |
| `retryAfterCapMs` | `86400000` | The longest wait that a `Retry-After` header can ask for. |
| `defaultLimit` | `50` | The page of a list call that names no limit. |
| `backoff.baseMs`, `backoff.maxMs` | `30000`, `21600000` | The retry delay when the answer has no `Retry-After`. |
| `allowHttp` | `false` | A development flag that allows `http:` URLs. |
| `retentionDays` | `30` | `webhooks.prune` deletes delivered rows older than this. |
| `pruneCron` | `23 * * * *` | The schedule of `webhooks.prune`, in UTC. |
| `disableOn` | `[]` | HTTP statuses that turn the endpoint off at once. |
| `autoDisable` | `false` | Turn the endpoint off when a delivery fails its last attempt. |
| `disableReasons` | `{}` | The name of each reason of the service, for example `{ status_410: 'gone' }`. |
| `retry.scheduleMs` | none | A fixed due time for each attempt, in place of the backoff. |
| `retry.on` | `transient` | Which failed attempts retry: `transient` (no answer, 408, 425, 429, 5xx) or `any`. |
| `signer` | the `Lw-*` format | The headers, the signed content and the body of each attempt. |
| `secretPrefix` | `lwsec_` | The prefix of each signing secret that the module makes. |
| `inactive` | `fail` | What an attempt does for an endpoint that is off: `fail` ends the delivery, `hold` waits `holdMs`. |
| `holdMs` | `60000` | The wait of a held attempt (1000 to 86400000). |

A bad key fails `createApp` with a `BootError` that names the key, for example
`webhooks.maxAttempts`.

## Endpoints {#endpoints}

An endpoint is a URL of a tenant, with a filter of event names. Each call takes the acting `Actor`
and works in `actor.tenantId`. A read needs `webhooks.read`, and a change needs `webhooks.write`. A
missing permission throws `webhooks.forbidden`.

### Creating an Endpoint {#creating-an-endpoint}

```ts
import { WEBHOOKS } from '@launchwrighthq/webhooks';

const { endpoint, secret } = await app.get(WEBHOOKS).createEndpoint(actor, {
  url: 'https://partner.example.com/hooks',
  events: ['episode.*'],
});
```

`createEndpoint` checks the URL, makes a signing secret and stores it sealed. The secret is in the
result once. Show it to the partner then, because no other call returns it. `events` holds event
names such as `episode.published`, prefix patterns such as `episode.*`, or `*`. An event name is
dotted snake case. A secret is `secretPrefix` and 32 random bytes as base64url. A project that keeps
an older contract sets its own prefix, for example `secretPrefix: 'whsec_'`.

A receiver that has its own key gives it as `secret` to `createEndpoint` or `rotateSecret`. It is 32 to
256 printable ASCII characters without a space. Another value throws `webhooks.endpoint.invalid`.

| Method | What it does |
|---|---|
| `updateEndpoint(actor, id, patch)` | Changes `url`, `events`, `description` or `active`. A new URL passes the check again. `disabledReason` (1 to 64 characters) goes with `active: false` and sets `disabled_at` and `disabled_reason`, for example `account`. A null `disabledReason` sets `disabled_at` and no reason. Without `active: false` it throws `webhooks.endpoint.invalid`. |
| `deleteEndpoint(actor, id)` | Removes the endpoint and its delivery log. |
| `rotateSecret(actor, id, { secret? })` | Makes a new secret, or takes `secret`, and returns it. The old one stops working at once. |
| `listEndpoints(actor)`, `getEndpoint(actor, id)` | The endpoints of the tenant, never with the secret. |
| `pageEndpoints(actor, { limit?, offset? })` | One page as `{ rows, total }`, newest first. |
| `listDeliveries(actor, { endpointId?, status?, limit?, offset? })` | The delivery log, newest first. `limit` is 1 to 200. |
| `pageDeliveries(actor, filter)` | One page of the log as `{ rows, total }`. |

A `limit` outside 1 to 200 fails with `db.page.invalid`, and a negative `offset` with
`webhooks.list.offset`.

### The URL Check {#the-url-check}

At create and at update, the URL must use `https:`, must have no user name or password, and must
have a host that resolves only to public addresses. A loopback, private, link-local, shared or
reserved address is refused, also with `allowHttp`. A refusal throws `webhooks.url.invalid` with
`context.reason`: `parse`, `scheme`, `credentials`, `host`, `unresolved` or `private`. The message
names the host and never the path, because a path can hold a token.

Each attempt goes through `safeFetch`, which checks the address again and connects to the address it
checked. A DNS change after the check cannot point a delivery into a private network.

### Endpoint Owners {#endpoint-owners}

An endpoint can have an owner inside its tenant, for example an account or an API key:
`createEndpoint(actor, { ..., owner: { kind: 'account', id: accountId } })`. `publish(..., { owner })`
reaches only the endpoints of that owner. A `publish` without `owner` reaches only the endpoints
without one. So one owner never gets the events of another in a shared tenant.
`listEndpoints(actor, { owner })` lists the endpoints of one owner.

## Sending Events {#sending-events}

`publish` creates one delivery for each active endpoint of the tenant whose filter takes the event.
It inserts the delivery rows and dispatches the `webhooks.deliver` jobs in one transaction. Pass
`tx` to commit them with the state change of the caller:

```ts
await db.transaction(async (tx) => {
  await episodes.markPublished(tx, episodeId);
  await app.get(WEBHOOKS).publish('episode.published', { episodeId, title }, tenantId, { tx });
});
```

When the transaction rolls back, no delivery exists. With `id`, a second `publish` of the same event
id queues nothing for an endpoint that already has it. `send(endpointId, { name, payload, tenantId },
{ tx })` queues one delivery for one endpoint, whatever its filter. It throws
`webhooks.endpoint.inactive` for an endpoint that is turned off.

Without a payload resolver, the body of every attempt is the same text:

```json
{"id":"<event id>","type":"episode.published","created_at":"2026-11-14T12:00:00.000Z","data":{"episodeId":"42"}}
```

### Signatures {#signatures}

Each attempt is a `POST` with these headers:

| Header | Value |
|---|---|
| `Lw-Signature` | `t=<unix seconds>,v2=<hex HMAC-SHA256>` of `<t>.<delivery id>.<body>`. The key is the secret as UTF-8. |
| `Lw-Event` | The event name. |
| `Lw-Delivery` | The delivery id. A retry and a resend send the same id, and the signature covers it. |
| `Content-Type`, `User-Agent` | `application/json` and `Launchwright-Webhooks/1`. |

A receiver dedupes on `Lw-Delivery`. `webhooks.signer` changes the wire format for a project that
keeps an older contract. `header`, `eventHeader`, `deliveryHeader` and `userAgent` rename the
headers, `version` names the entry of the signature header, `content: 't.body'` signs `<t>.<body>`
without the delivery id, and `envelope` renames the body fields. A null in `envelope` leaves a field
out. A null `data` puts the fields of the payload object at the root, before the envelope fields, so
the body is `{ ...payload, event, delivery }`. With every `envelope` field null, the body is the
payload object alone, and only the event header names the event.

### Attempts and Retries {#attempts-and-retries}

Each attempt is one `webhooks.deliver` job. A 2xx answer makes the delivery `delivered`. The
service retries these results: no answer (a network error, a timeout or a DNS failure), 408, 425,
429 and 5xx. The next attempt waits for the `Retry-After` of the answer, in seconds or as an HTTP
date, cut to `retryAfterCapMs` (24 hours). Without it, the wait is `min(maxMs, baseMs * 2^(attempt - 1))` times a random
factor from 0.5 to 1.0.

A product with a published retry list sets `retry.scheduleMs`. Attempt n is then due
`scheduleMs[n - 1]` milliseconds after the delivery is created or resent. The length of the list is
the number of attempts, and `Retry-After` does not change the list:

```ts
webhooks: { retry: { scheduleMs: [0, 60_000, 300_000, 1_800_000, 7_200_000] } },
```

A redirect, any other 4xx, an address that `safeFetch` refuses, and a secret that does not open stop
the delivery at once as `failed`. A product that promises a fixed number of attempts for every
failure sets `retry.on: 'any'`, and then these results retry too. After `maxAttempts` attempts, the delivery is `failed`. A status in
`disableOn` also turns the endpoint off. With `autoDisable`, a delivery that fails its last attempt
turns the endpoint off. An `updateEndpoint` with `active: true` turns it on again. The column
`disabled_reason` holds `status_<code>` or `failures`, and `disableReasons` renames them. Your code
turns an endpoint off with its own reason through `updateEndpoint(actor, id, { active: false,
disabledReason: 'account' })`.

A failed HTTP attempt does not throw. The service records it and dispatches the next job in one
transaction, so the queue driver needs the `delay` capability. The queue retries the job itself only
when the service throws, for example when the database does not answer. Then an attempt can arrive
twice, so receivers dedupe on `Lw-Delivery`. See [Queues](queues.md).

### Payload Resolvers {#payload-resolvers}

A resolver builds the data of an event at each attempt, so the delivery row holds no content. Then
`publish` stores its payload as a reference and the body stays null:

```ts
app.get(WEBHOOKS).resolver('episode.published', async (ref, { tenantId }) => {
  return episodes.summary(tenantId, (ref as { episodeId: string }).episodeId);
});
await app.get(WEBHOOKS).publish('episode.published', { episodeId }, tenantId, { tx });
```

Each attempt signs the body that the resolver gives. A null or undefined result ends the delivery
as `failed` with `webhooks.source.gone`, with no retry and no failure count on the endpoint. A
resolver that throws holds the attempt for `holdMs` (see [Held Attempts](#held-attempts)), so a
source that is down delays the delivery and never drops it. Register each resolver at boot,
because every replica runs attempts. An event without a resolver keeps the stored body.

### Held Attempts {#held-attempts}

By default, an attempt for an endpoint that is turned off ends the delivery as `failed`. With
`inactive: 'hold'`, the attempt waits instead. The same attempt runs again after `holdMs` (60 s),
and it sends once the endpoint is on again. A held attempt keeps its attempt count, its due time and
the failure count of the endpoint, so `retry.scheduleMs` still counts from the creation.

`gate(check)` asks your code before each attempt. A gate that gives false counts as an endpoint that
is off, for example while the account of the owner is suspended:

```ts
app.get(WEBHOOKS).gate(async (endpoint, { tenantId }) => accounts.isActive(tenantId, endpoint.ownerId));
```

A gate or a resolver that throws holds the attempt, whatever `inactive` says. The log gets the
error, and the `error` column says `webhooks.gate.failed` or `webhooks.resolver.failed`. Register
the gate at boot on every replica. Each held delivery runs one job every `holdMs`, so delete an
endpoint that stays off.

### Test Sends {#test-sends}

A "send test event" button calls `test`. It sends one attempt now, also to an endpoint that is off,
and returns the answer of the receiver:

```ts
const { status, ok, deliveryId } = await app.get(WEBHOOKS).test(endpointId, { name: 'ping', payload: {}, tenantId }, { record: true });
```

`status` is null when no answer came, and `ok` is true for a 2xx. No retry follows, the failure
count does not change, and `disableOn` does not apply. With `record: true`, the attempt is a
finished row of the delivery log, and it gets no job.

### Failing Endpoints {#failing-endpoints}

A failed attempt adds 1 to `consecutive_failures`, and a delivered attempt sets it to 0. At
`failingAfter`, the endpoint gets `failing = true` and the event `webhooks.endpoint_failing` goes to
the outbox in the same transaction. The payload is
`{ endpointId, tenantId, consecutiveFailures }`. A failing endpoint still gets deliveries. A
delivered attempt clears the mark.

```ts
import { endpointFailing } from '@launchwrighthq/webhooks';

app.events.on(endpointFailing, async ({ endpointId }) => alerts.endpointFailing(endpointId));
```

See [Events](events.md) for the relay.

A change of an endpoint emits an event on the kernel event bus in the transaction of the change:
`endpointCreated`, `endpointUpdated`, `endpointDeleted` and `secretRotated`. The outbox row commits
or rolls back with the change, and an in-process handler runs after the commit. The payload is
`{ endpointId, tenantId, url, events, active }`, and it never holds the signing secret.

### Resending a Delivery {#resending-a-delivery}

`resend(actor, deliveryId)` sets a `delivered` or `failed` delivery back to `pending` and dispatches
attempt 1. The id and the body stay the same, and the delivery gets a full set of attempts. It throws
`webhooks.resend.pending` while the delivery is `pending`, and `webhooks.endpoint.inactive` when the
endpoint is off.

### One Attempt from Another Module {#one-attempt}

A module with its own delivery table sends one signed attempt with `attemptDelivery`. The
`partners` module sends its postbacks this way. `method: 'GET'` sends no body and signs the query
of `url` without the `?`, so `Lw-Signature` covers `<t>.<delivery id>.<query>`. `keep: { bytes }`
returns the answer headers and the first `bytes` of the body in `response`:

```ts
import { attemptDelivery, signedContent, WEBHOOKS_IO } from '@launchwrighthq/webhooks';

const io = app.get(WEBHOOKS_IO);
const outcome = await attemptDelivery(io.fetch, { method: 'GET', url, body: '', secret, event: 'goal.1', deliveryId, timeoutMs: 10_000, keep: { bytes: 4096 } }, () => io.now());
```

`signer: null` sends a request with no signature, event or delivery header, for a receiver that takes
a plain postback. It ignores `secret`.

`signedContent(req)` gives the bytes that the signature covers, for a receiver test.

## Receiving Webhooks {#receiving-webhooks}

`verifyInbound(rawBody, headers, verifier)` checks a body and returns `{ id, timestamp, dedupeKey,
body, text(), json() }`. `rawBody` must be the raw request bytes as a `Uint8Array`. A body that you
parsed and serialized again has other bytes and fails. A string or an object throws
`webhooks.inbound.body`. Every compare uses `safeEqual`.

```ts
import { routes } from '@launchwrighthq/http';
import { DB } from '@launchwrighthq/db';
import { receiveInbound, standardWebhooks } from '@launchwrighthq/webhooks';

export default routes((r) => {
  r.post('/hooks/hosting', async ({ ctx }) => {
    const raw = new Uint8Array(await ctx.req.arrayBuffer());
    return ctx.get(DB).transaction(async (tx) => {
      const hook = await receiveInbound(tx, 'hosting', raw, ctx.req.headers, standardWebhooks(hostingSecret));
      if (hook.duplicate) return undefined;
      await episodes.importFromHosting(tx, hook.json());
      return undefined;
    });
  });
});
```

`receiveInbound` runs `verifyInbound`, then `dedupeInbound` of the `queue` module. It returns the
verified body with `duplicate: true` when the key was seen before. Pass the transaction of the
handler as the first argument, so a rolled-back handler does not mark the key.

### Verifiers {#verifiers}

| Verifier | Headers | Signed content | Tolerance |
|---|---|---|---|
| `lwSignature(secret, toleranceSec = 300)` | `Lw-Signature`, `Lw-Delivery` | `<t>.<Lw-Delivery>.<body>`, hex, entry `v2` | yes |
| `hmacSha256Hex(header, secret, { idHeader? })` | the named header, `sha256=` prefix optional | `<body>`, hex | none |
| `hmacSha256(header, secret, { encoding?, idHeader? })` | the named header, `sha256=` prefix optional | `<body>`, hex (default) or standard base64; an empty secret throws when the verifier is made | none |
| `standardWebhooks(secret, toleranceSec = 300)` | `webhook-id`, `webhook-timestamp`, `webhook-signature` (or `svix-*`) | `<id>.<timestamp>.<body>`, base64, key from `whsec_<base64>` | yes |

A timestamp of 13 digits or more counts as milliseconds, and the verified timestamp keeps the
fraction of a second in both runtimes. The part of a `whsec_` secret after the prefix must be
standard base64 with its padding. Any other secret throws `webhooks.inbound.secret` when the
verifier is made, in TS and in Python. A failure throws
`webhooks.inbound.header`, `webhooks.inbound.timestamp` or `webhooks.inbound.signature`. The error never holds a secret or a signature value. A project can
write its own `InboundVerifier` with `{ name, verify({ body, headers, nowSec }) }`. It returns
`dedupeKey` only for a value that its signature covers.

### Duplicates and Replays {#duplicates-and-replays}

The dedupe key is always a value that the signature covers. With `lwSignature` and
`standardWebhooks`, an attacker that changes the id header breaks the signature. With
`hmacSha256Hex`, the key comes from the signature, which the body fixes, so a replay is a duplicate.
A sender of that kind that sends the same body twice gets the second one marked as a duplicate.

> [!NOTE]
> The `v1` entry of `Lw-Signature` signed `<t>.<body>` with no delivery id. A receiver refuses a
> header that has only `v1` entries with `webhooks.inbound.header`. Upgrade the receiver and the
> sender together.

## Console Pages {#console-pages}

The submodule `@launchwrighthq/webhooks/console` needs the modules `console` and `api`. It exports
`webhooksConsole`, which adds the endpoint and delivery pages. The leaves come from
`webhooksProvider`.

```ts
import { webhooksConsole } from '@launchwrighthq/webhooks/console';

consoleRoutes(app, { extensions: [webhooksConsole] });
```

Lists answer `{ rows, total }`, newest first, with `page` and `pageSize` (default 25, at most 200).
No answer holds the sealed secret, and a delivery has no `body`. A create answers
`{ endpoint, secret }` and a rotate answers `{ id, secret }`. The console shows the secret once. Each
write writes an audit row, and the audit log redacts the key `secret`.

## Webhooks in Python {#webhooks-in-python}

`launchwright-webhooks` (import `launchwright.webhooks`) checks the signature of an inbound webhook
on the raw body. It uses the same schemes, header names and error codes as TypeScript, and compares
with `safe_equal`. It does not sign, send or dedupe. A FastAPI worker that receives a webhook needs
no copied check code:

```python
from fastapi import Request
from launchwright.webhooks import standard_webhooks, verify_inbound

async def hosting_hook(request: Request) -> None:
    hook = verify_inbound(await request.body(), request.headers, standard_webhooks(hosting_secret))
    await import_episode(hook.dedupe_key, hook.json())
```

| Part | Names |
|---|---|
| Check | `verify_inbound(raw_body, headers, verifier, now=, clock=)` gives a `VerifiedInbound` with `id`, `timestamp`, `body`, `dedupe_key`, `text()` and `json()`. |
| Schemes | `lw_signature(secret, tolerance_sec=)`, `hmac_sha256(header, secret, encoding=, id_header=)`, `hmac_sha256_hex(header, secret, id_header=)`, `standard_webhooks(secret, tolerance_sec=)` and `DEFAULT_TOLERANCE_SEC` (300). |
| Own scheme | `InboundVerifier`, `FunctionVerifier(name, check)`, `Verified`, `Refused`, `VerifyOutcome` and `VerifyFailure`. |

`raw_body` is `bytes`, from `await request.body()`. A `str` or a parsed object raises
`webhooks.inbound.body`. The timestamp check is `check_timestamp` of the Python kernel, so a value
of 13 digits or more counts as milliseconds, as in TS. A failed check raises `webhooks.inbound.header`,
`webhooks.inbound.timestamp` or `webhooks.inbound.signature`.

Python has no receipt table and reads no config key. To drop a replay, the handler records
`dedupe_key` in a table of its own module, in the transaction of the handler. The dedupe key is a
value that the signature covers (see [Duplicates and Replays](#duplicates-and-replays)).

## Testing {#testing}

`@launchwrighthq/webhooks/testing` gives `webhooksTables`, `createWebhookTables(db)` and
`recordingFetch(answer)`. `recordingFetch` is a `SafeFetch` double: it records each request and calls
`answer` for the response. An answer that throws stands for a network error. Bind it in
`WEBHOOKS_IO` to test the outbound path.

The inbound check needs no app. Sign a body with `lwSignatureHeader` and check it:

```ts
import { generateSecret, lwSignature, lwSignatureHeader, verifyInbound } from '@launchwrighthq/webhooks';
import { describe, expect, it } from 'vitest';

describe('the partner webhook check', () => {
  const secret = generateSecret();
  const body = new TextEncoder().encode(JSON.stringify({ id: 'evt_1', type: 'episode.published', data: { episodeId: '42' } }));
  const now = Math.floor(Date.now() / 1000);

  it('accepts a body with a good signature', () => {
    const headers = { 'Lw-Signature': lwSignatureHeader(secret, now, 'del_1', body), 'Lw-Delivery': 'del_1' };

    const hook = verifyInbound(body, headers, lwSignature(secret));

    expect(hook.dedupeKey).toBe('del_1');
    expect(hook.json()).toMatchObject({ type: 'episode.published' });
  });

  it('refuses a body that changed after signing', () => {
    const headers = { 'Lw-Signature': lwSignatureHeader(secret, now, 'del_1', body), 'Lw-Delivery': 'del_1' };
    const changed = new TextEncoder().encode('{"id":"evt_1"}');

    expect(() => verifyInbound(changed, headers, lwSignature(secret))).toThrow(expect.objectContaining({ code: 'webhooks.inbound.signature' }));
  });
});
```

The outbound path needs an app with `db`, `queue`, `secrets`, `rbac` and `webhooks`. The module tests
boot it on PGlite. This excerpt shows only the part that is yours: a provider that replaces the
outside world of the module, and the check of the request that the first attempt sends.

```ts
import { provider } from '@launchwrighthq/kernel';
import { WEBHOOKS_IO } from '@launchwrighthq/webhooks';
import { recordingFetch } from '@launchwrighthq/webhooks/testing';

const fetch = recordingFetch(() => new Response(null, { status: 200 }));

const testIo = provider({
  name: 'webhooks-test-io',
  requires: ['webhooks'],
  register: (app) =>
    app.singleton(WEBHOOKS_IO, () => ({
      fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      now: () => Date.now(),
      random: () => 1,
    })),
});

// After publish('episode.published', ...) and one run of the webhooks.deliver job:
// fetch.calls[0].headers.get('Lw-Event') is 'episode.published'.
```

The fake `lookup` makes the host of the endpoint resolve to a public address, so the URL check
passes with no DNS query. An answer of `new Response(null, { status: 503 })` tests the retry path.

The default `WEBHOOKS_IO` is a copy of `defaultWebhookIo` with `now` from the kernel `CLOCK`. So a
fake clock that the test binds moves the signed timestamp and the `durationMs` of each attempt.
`app.get(WEBHOOKS_IO)` is not `defaultWebhookIo` itself: compare the two by field.

The module tests run on PGlite with the real `RbacStore` and a real sealed box. The cases of
`fixtures/signatures/vectors.json` run in both languages. No test calls a live service.

The endpoint writes of `WebhookService` (`createEndpoint`, `updateEndpoint`, `deleteEndpoint`,
`rotateSecret`, `resend`, `prune`) take an optional `{ tx }`, as `send` and `publish` do. See
[Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Reference {#reference}

- [Module webhooks](../reference/modules/webhooks.md): every config key, export, table and route.
- [Queues](queues.md): the `webhooks.deliver` job and the `delay` capability.
- [Events](events.md): the outbox that carries `webhooks.endpoint_failing`.
- [Notifications](notifications.md): a way to tell an owner about a failing endpoint.
