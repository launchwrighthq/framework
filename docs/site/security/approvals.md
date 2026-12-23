---
title: Approvals
sources:
  - modules/approvals/README.md
  - modules/approvals/ts/src/config.mts
  - modules/approvals/ts/src/permissions.mts
  - modules/approvals/ts/src/services/approvals.mts
  - modules/approvals/ts/src/services/kinds.mts
  - modules/approvals/ts/src/services/types.mts
  - modules/approvals/ts/src/provider.mts
  - modules/approvals/ts/src/tokens.mts
  - modules/approvals/ts/src/services/notices.mts
  - modules/approvals/ts/src/services/notice-notify.mts
  - modules/approvals/ts/src/console/index.mts
  - modules/approvals/ts/src/console/http/approvals.mts
synced:
  commit: 616547c53
  hash: sha256:82d589ea7ea93c562b96d2ad8415ba126c75eea1dc5062a2085b5f5515a79241
---

# Approvals

- [Introduction](#introduction)
- [Defining a Kind](#defining-a-kind)
  - [The Payload Schema](#the-payload-schema)
  - [Registering the Kind](#registering-the-kind)
  - [Organisation Kinds](#organisation-kinds)
- [Filing a Request](#filing-a-request)
- [Staff Notices](#staff-notices)
- [Reviewing a Request](#reviewing-a-request)
  - [Who May Review](#who-may-review)
  - [Approving](#approving)
  - [A Failed Apply](#a-failed-apply)
  - [Races](#races)
  - [Keep-Open Requests](#keep-open)
- [Reading the Queue](#reading-the-queue)
- [Config](#config)
- [Console Pages](#console-pages)
  - [The Review Component](#the-review-component)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The `approvals` module gives a project a queue of requests that a second person must approve. A
module defines a kind of request with a payload schema, a review permission and an `apply`
function. A user files a request. A reviewer approves or rejects it. An approval runs `apply` in the
same transaction as the state change. The module is TypeScript only.

This page adds a rule to the `podcasts` project: an editor cannot publish an episode alone. The
editor files a request of the kind `episodes.publish`, and a producer approves it.

```bash
lw add approvals
```

The provider requires `db`, `rbac` and `audit`. Without one of them, `createApp` fails with
`kernel.provider.missing`.

## Defining a Kind {#defining-a-kind}

### The Payload Schema {#the-payload-schema}

`defineApprovalKind` takes the kind name, a zod schema for the payload, the review permission and
`apply`. A kind name is lower case words with dots. The permission is a leaf `area.verb`. A bad name
or leaf throws a `BootError` with the code `approvals.kind.malformed` or `approvals.kind.permission`.

```ts
import { defineApprovalKind } from '@launchwrighthq/approvals';
import { z } from '@launchwrighthq/kernel';

export const publishEpisode = defineApprovalKind({
  kind: 'episodes.publish',
  schema: z.object({ episodeId: z.string().uuid() }),
  permission: 'episodes.approve',
  async apply(payload, ctx) {
    // ctx.db is the transaction of the state change.
    await ctx.db.update(episodes).set({ status: 'published' }).where(eq(episodes.id, payload.episodeId));
  },
});
```

The table stores the JSON form of the payload, and the schema parses it again before `apply`. So the
schema must accept its own JSON input. A `z.date()` field fails. A `z.coerce.date()` field works.

### Registering the Kind {#registering-the-kind}

The module that defines the kind registers it and registers the leaf of its permission. Boot fails
with `approvals.kind.permission` when no module registers the leaf.

```ts
import { APPROVALS } from '@launchwrighthq/approvals';
import { provider } from '@launchwrighthq/kernel';
import { definePermissions, PERMISSIONS } from '@launchwrighthq/rbac';

export default provider({
  name: 'episodes',
  requires: ['approvals'],
  register(app) {
    app.get(PERMISSIONS).register(definePermissions('episodes', ['approve']));
    app.get(APPROVALS).register(publishEpisode);
  },
});
```

### Organisation Kinds {#organisation-kinds}

A kind can belong to an organisation, such as a partner of the `partners` module. The kind then
names the organisation and a subject of each request, and the leaf of the organisation side:

| Part | Meaning |
|---|---|
| `orgLeaf` | The leaf of the organisation side that files and withdraws a request. It needs `org`. |
| `org(payload)` | The organisation of a request, stored in `org_id`. |
| `subject(payload)` | The subject. A second pending request of one kind and subject throws `approvals.request.open`. |
| `input` | The schema of the reviewer's input, such as a transaction hash. A bad input throws `approvals.input.invalid`. |
| `reject(payload, ctx)` | Runs in the transaction of a rejection. A throw keeps the request as it was. |
| `withdraw(payload, ctx)` | Lets the organisation withdraw a request, in its transaction. Without it, `withdraw` throws `approvals.withdraw.unsupported`. |
| `load(payload, ctx)` | The review detail of a request. |

The organisation reads its own requests with `get(actor, id, { org })` and `list(actor, { orgId })`.
`review(id, 'approve', actor, reason, { input })` passes the input to `apply` as `ctx.input`. The
payout requests of [Partners](../payments-growth/partners.md#payouts) are a kind of this sort.

## Filing a Request {#filing-a-request}

`request(kind, payload, actor)` checks the payload and stores a `pending` request in
`actor.tenantId`. It takes the kind object or its name. It does not check a permission: the endpoint
or the module that files the request does.

```ts
const approvals = app.get(APPROVALS);
const filed = await approvals.request(publishEpisode, { episodeId }, editor);
```

A payload that fails the schema throws `approvals.payload.invalid`. An unknown kind throws
`approvals.kind.unknown`. The requester can cancel a pending request with `cancel(id, actor)`. Anyone
else gets `approvals.cancel.denied`.

`request` and `cancel` take `{ tx }` as their last argument. The request row, its audit row and
its event then join the transaction of the caller, and a rollback there removes all three. See
[Joining a Transaction](../architecture/kernel-container.md#joining-a-transaction).

## Staff Notices {#staff-notices}

A new request sends one notice to each user who holds the permission of its kind, in the tenant or
through a global role. The requester gets none. Add a channel after boot. Without a channel, no
notice goes:

```ts
import { APPROVAL_NOTICES, notifyNoticeChannel } from '@launchwrighthq/approvals';
import { NOTIFY } from '@launchwrighthq/notify';

app.get(APPROVAL_NOTICES).use(notifyNoticeChannel(app.get(NOTIFY)));
```

`notifyNoticeChannel` registers the notification `approvals.request_new` and queues it in the
transaction of the send. With several channels, `notify` goes first, then `telegram`. The
`partners` module gives a `telegram` channel through the brand bot.

Column `notices_sent` of the request records each user in the transaction of the send. A replay of
`approvals.request_created`, or a second replica, sends nothing twice. A channel with no address
for a user gives the record back. A failed send logs `approvals.notice.failed`, and the next run
retries that user only.

## Reviewing a Request {#reviewing-a-request}

### Who May Review {#who-may-review}

A reviewer needs two leaves in the tenant of the request: `approvals.review` and the permission of the
kind. A missing leaf throws `approvals.denied` and names it. The requester cannot review their own
request (`approvals.review.self`), unless `approvals.allowSelfReview` is `true`. A `system` actor is
not checked.

### Approving {#approving}

```ts
await approvals.review(filed.id, 'approve', producer, 'Checked the show notes');
```

An approval opens a transaction, moves the row to `approved` and runs `apply(payload, { db, actor,
tenantId, request })`. Write through `ctx.db`, so a failure rolls back the write and the state change
together. A rejection moves the row to `rejected` and runs the `reject` of the kind, when it has one.
A decision other than `approve` or
`reject` throws `approvals.review.decision`.

### A Failed Apply {#a-failed-apply}

When `apply` throws, the transaction rolls back and the request stays `pending`. `review` throws
`approvals.apply.failed` with the error as its cause. The row keeps a safe summary in `last_error`.
The summary is the error code or class name, then the message. URL user info is removed and URL
queries are cut. The summary has 300 characters at most. A later review can try again, and an approval clears the summary.

### Races {#races}

Every state change goes through one function that updates the row only where the id, the tenant and
the old state match. Of two reviewers that race, one wins. The other gets
`approvals.transition.conflict` with the current state in the context. A request moves from `pending`
to `approved`, `rejected` or `cancelled` and nowhere else.

`ApprovalService` emits an event on the kernel event bus in the transaction of each change:
`requestCreated`, `requestApproved`, `requestRejected` and `requestCancelled`. The outbox row
commits or rolls back with the change, and an in-process handler runs after the commit. The
payload holds `requestId`, `tenantId`, `kind`, `state`, `requestedBy` and `reviewedBy`.
`requestApproved` goes into the transaction of the approval after the `apply` of the kind returns,
so a failed `apply` emits no event.

### Keep-Open Requests {#keep-open}

Some work ends after the approval, for example a guest episode that goes live only when its
recording arrives. A kind with `keepOpen: true` and a `subject` keeps its request open: the
approval runs `apply` and records the reviewer, and the request stays `pending`.

```ts
defineApprovalKind({ name: 'episodes.guest', subject: (p) => p.episodeId, keepOpen: true, /* ... */ });

await app.get(APPROVALS).close('episodes.guest', episodeId, actor, { tx });
```

A second approval of the request throws `approvals.held.conflict`, which maps to 409. A reviewer can
still reject the request, for example when the recording never comes. It then moves to `rejected` and
runs the `reject` of the kind, which takes back what `apply` did. Without a `reject`, the rejection of an
approved request throws `approvals.reject.capability`.

Pass `reviewedBy`, the reviewer that the person saw, in the options of `review()`. When another review
came first, the call throws `approvals.held.conflict` or `approvals.transition.conflict`. The console
page always sends it.

`close` moves
the approved open request of the kind and subject to `approved`, writes the audit row
`approvals.close` and emits `approvals.request_approved`. It gives `undefined` when no such request
is open. A `keepOpen` kind without `subject` throws `approvals.kind.keep_open`.

## Reading the Queue {#reading-the-queue}

| Method | Gives |
|---|---|
| `get(actor, id)` | One request of `actor.tenantId`, or `undefined`. |
| `list(actor, filter?)` | Requests, newest first. Filters: `state`, `kinds`, `requestedBy`, `limit`, `offset`. |
| `count(actor, filter?)` | The number that `list` gives for the same filter, without the page. |
| `pendingCount(actor, kinds?)` | The pending requests, for a console badge. |
| `kinds()` | Every registered kind, sorted by name. |

An actor with `approvals.read` sees every request of the tenant. An actor without it sees only the
requests that the actor made. `pendingCount` without `approvals.read` throws `approvals.forbidden`.
Without `kinds`, it counts only the kinds whose review permission the actor holds. A request of
another tenant is `approvals.request.not-found`. A `limit` outside 1 to `maxLimit` throws
`db.page.invalid`.

Each state change writes an [audit row](audit-log.md) in the transaction of the change:
`approvals.request`, `approvals.approve`, `approvals.reject` or `approvals.cancel`, with
`meta.kind`. When the audit write fails, the change rolls back, the request stays as it was, and the
call throws `approvals.audit.failed`.

## Config {#config}

| Key | Default | Meaning |
|---|---|---|
| `approvals.maxLimit` | `200` | The largest page that `list` gives. |
| `approvals.defaultLimit` | `50` | The page that `list` gives when the caller names no limit. |
| `approvals.summaryMax` | `300` | The most characters of a stored error summary (`last_error`). |
| `approvals.allowSelfReview` | `false` | `true` lets a requester review their own request. |

## Console Pages {#console-pages}

`approvalsConsole` of `@launchwrighthq/approvals/console` adds the queue to the console:

```ts
consoleRoutes(app, { extensions: [approvalsConsole] });
```

| Route | Leaf |
|---|---|
| `GET /v1/console/approvals`, `GET /v1/console/approvals/count`, `GET /v1/console/approvals/:id` | `approvals.read` |
| `GET /v1/console/approvals/kinds` | `console.enter` |
| `POST /v1/console/approvals/:id/review` | `approvals.review` |

The review goes through `review()`, so the reviewer also needs the leaf of the kind. A refusal answers
with its code: 403 for `approvals.review.self` and `approvals.denied`, 404 for
`approvals.request.not-found`, 400 for `approvals.input.invalid` and 409 for
`approvals.transition.conflict`, `approvals.held.conflict` and `approvals.reject.capability`.

### The Review Component {#the-review-component}

The request page shows the payload as JSON. `defineReview` gives a kind its own component. The
component gets the request with `detail`, the answer of the kind's `load`, and `setInput`, which sets
the input that an approval posts:

```tsx
import { defineReview } from '@launchwrighthq/console/react';

export const guestReview = defineReview('episodes.guest', ({ request, setInput }) => (
  <>
    <p>Guest: {(request.detail as { name: string } | null)?.name}</p>
    {setInput ? <input aria-label="Recording link" onChange={(e) => setInput({ link: e.target.value })} /> : null}
  </>
));
```

Pass it to `ConsoleApp` as `reviews={[guestReview]}`. The `input` schema of the kind parses the
input, and a bad one keeps the request `pending`. `detail` is `null` for a reader who does not hold
the permission of the kind. When `load` fails, `detail` is `null` and `detailFailed` is true, and the page
shows a notice above the component. `setInput` is absent when the reader cannot approve the request.

## Testing {#testing}

`ApprovalService` runs on the PGlite database of `createTestDb`, with the real `RbacStore` and
`AuditService`. This test files a request, refuses a self-review and approves as a second user:

```ts
import { approvalsPermissions, ApprovalService, defineApprovalKind, requests } from '@launchwrighthq/approvals';
import { auditLog, AuditService } from '@launchwrighthq/audit';
import { createTestDb } from '@launchwrighthq/db/testing';
import { z } from '@launchwrighthq/kernel';
import { type Actor, createPermissionRegistry, definePermissions, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TENANT = '0190f0f0-0000-7000-8000-00000000000a';
const SYSTEM: Actor = { userId: 'system', tenantId: TENANT, via: 'system' };
const actor = (userId: string): Actor => ({ userId, tenantId: TENANT, via: 'session' });
const EPISODE = '0190f0f0-0000-7000-8000-0000000000e1';

const published: string[] = [];
const publishEpisode = defineApprovalKind({
  kind: 'episodes.publish',
  schema: z.object({ episodeId: z.string().uuid() }),
  permission: 'episodes.approve',
  apply(payload) {
    published.push(payload.episodeId);
  },
});

let db: Awaited<ReturnType<typeof createTestDb>>;
let approvals: ApprovalService;

beforeEach(async () => {
  published.length = 0;
  db = await createTestDb([roles, rolePermissions, userRoles, auditLog, requests]);
  const registry = createPermissionRegistry([rbacPermissions, approvalsPermissions, definePermissions('episodes', ['approve'])]);
  const rbac = new RbacStore(db, registry);
  approvals = new ApprovalService({ db, rbac, audit: new AuditService(db) });
  approvals.register(publishEpisode);
  const producer = await rbac.createRole(SYSTEM, { slug: 'producer', label: 'Producer' });
  await rbac.grant(SYSTEM, producer.id, ['approvals.read', 'approvals.review', 'episodes.approve']);
  for (const user of ['ada', 'maya']) await rbac.assign(SYSTEM, user, producer.id);
});

afterEach(async () => {
  await db.close();
});

describe('episode publishing', () => {
  it('needs a second person to approve the request', async () => {
    const filed = await approvals.request(publishEpisode, { episodeId: EPISODE }, actor('ada'));
    await expect(approvals.review(filed.id, 'approve', actor('ada'))).rejects.toMatchObject({ code: 'approvals.review.self' });
    expect(published).toEqual([]);
    await approvals.review(filed.id, 'approve', actor('maya'), 'Checked the show notes');
    expect(published).toEqual([EPISODE]);
  });
});
```

## Reference {#reference}

- [Module approvals](../reference/modules/approvals.md): config keys, the table and the exports.
- [Authorization](authorization.md): the leaves `approvals.read` and `approvals.review`.
- [Audit Log](audit-log.md): the rows of each decision.
