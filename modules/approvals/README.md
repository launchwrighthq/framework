# approvals

Role: `ts` ([framework roles](../../docs/site/getting-started/project-structure.md#framework-roles)).

`@launchwrighthq/approvals` gives an approval queue to a Launchwright project. A module defines
a kind of request with a payload schema, a review permission and an `apply` function. A user
files a request, a reviewer approves or rejects it, and an approval runs `apply` in the same
transaction as the state change. Spec sections 2.11.4 (`approvals` row) and 2.22 (one guarded
function per state machine) describe it. The module is TS only.

## What it gives

| Part | Exports |
|---|---|
| Kinds | `defineApprovalKind`, `ApprovalKind`, `ApprovalKindDefinition`, `ApplyContext`, `KindRegistry`, `KIND` |
| Queue | token `APPROVALS`, `Approvals`, `ApprovalService`, `ApprovalDeps`, `ApprovalRequest`, `ApprovalFilter`, `ApprovalState`, `ReviewDecision`, `TRANSITIONS`, `AUDIT_ENTITY` |
| Events | `requestCreated`, `requestApproved`, `requestRejected`, `requestCancelled` (`contracts/events/approvals.json`). `ApprovalService` emits each one in the transaction of the change. The outbox row commits with the change, and an in-process handler runs after the commit. |
| Notices | token `APPROVAL_NOTICES`, `RequestNotices`, `NoticeChannel`, `notifyNoticeChannel` (notification `approvals.request_new`). Each holder of the permission of the kind gets one notice of a new request; column `notices_sent` keeps one send per user. |
| Table | `requests` (also from `@launchwrighthq/approvals/schema`) |
| Provider | `approvalsProvider` (requires `db`, `rbac`, `audit`), config schema `approvalsConfig` |
| Leaves | `approvalsPermissions`: `approvals.read`, `approvals.review` |

`APPROVALS` is the queue and the kind registry together:

| Method | What it does |
|---|---|
| `register(kind)` | Adds a kind. Call it in the `register()` of the module that owns the kind. |
| `kinds()` | Every kind, sorted by name. |
| `request(kind, payload, actor)` | Checks the payload and stores a `pending` request in `actor.tenantId`. |
| `review(id, 'approve' \| 'reject', actor, reason?, { input?, reviewedBy?, tx? })` | Checks the permissions, then approves or rejects. `reviewedBy` is the reviewer that the caller saw on the request. When the stored one differs, it throws `approvals.held.conflict` or `approvals.transition.conflict`. |
| `cancel(id, actor)` | Cancels a pending request. Only the requester can cancel. |
| `withdraw(id, actor, { org? })` | Cancels a pending request of a kind with `withdraw`, for its organisation side, and runs the hook in the transaction. |
| `close(kind, subject, actor, { tx? })` | Moves the approved open request of a `keepOpen` kind and subject to `approved`, with the audit row `approvals.close` and the event `approvals.request_approved`. `undefined` when none is open. |
| `load(request)` | The review detail of the kind's `load`, or `null`. |
| `get(actor, id, { org? })` | One request of `actor.tenantId`, or `undefined`. With `org`, any request of that organisation. |
| `list(actor, filter?)` | Requests of `actor.tenantId`, newest first. Filters: `state`, `kinds`, `requestedBy`, `orgId`, `subject`, `limit`, `offset`. |
| `count(actor, filter?)` | The number of requests that `list` gives for the same filter, without `limit` and `offset`. |
| `pendingCount(actor, kinds?)` | The number of pending requests in `actor.tenantId`, for the console badge. |

## Organisation kinds

A kind of an organisation, such as a partner, adds optional parts to `defineApprovalKind`:

| Part | Meaning |
|---|---|
| `orgLeaf` | The leaf of the organisation side that files and withdraws a request. It needs `org`. |
| `org(payload)` | The organisation of a request, stored in `org_id`. |
| `subject(payload)` | The subject. A second pending request of the same kind and subject throws `approvals.request.open`. |
| `input` | The schema of the reviewer's input to an approval, such as a transaction hash. `review(..., { input })` passes it; `apply` reads `ctx.input`. A bad input throws `approvals.input.invalid` before the transaction. |
| `reject(payload, ctx)` | Runs in the transaction of a rejection. A throw keeps the request as it was. With `keepOpen`, the request can be approved already, so the hook also takes back what `apply` did. |
| `withdraw(payload, ctx)` | Present when the organisation may withdraw a request; runs in its transaction. Without it, `withdraw` throws `approvals.withdraw.unsupported`. |
| `load(payload, ctx)` | The review detail of a request. |
| `keepOpen` | True: an approval runs `apply` and records the reviewer, but the request stays `pending` until the requesting side calls `close`, for example when a bot goes live. A second approval throws `approvals.held.conflict`. A rejection still works: it moves the request to `rejected` and runs `reject`. Without `reject`, an approved request cannot be rejected: `approvals.reject.capability`. It needs `subject`, else `defineApprovalKind` throws `approvals.kind.keep_open`. |

## Table `approvals_requests`

Module `approvals`, key `requests`. The table map (`db.tables.approvals.requests`) can rename it.

| Column | Type | Meaning |
|---|---|---|
| `id` | uuid | UUID v7. |
| `tenant_id` | uuid | The tenant of the requester. |
| `kind` | text | The kind name. |
| `payload` | jsonb | The JSON form of the payload. |
| `state` | text | `pending`, `approved`, `rejected` or `cancelled`. |
| `requested_by` | text | The user id of the requester. |
| `reviewed_by`, `reason` | text, null | The reviewer and the reason. Null for a cancelled request. |
| `org_id`, `subject` | text, null | The organisation and the subject of a kind that names them. |
| `last_error`, `last_error_at` | text, timestamptz, null | A safe summary of the last failed `apply`. Cleared by an approval. |
| `created_at`, `updated_at`, `decided_at` | timestamptz | `decided_at` is set when the request leaves `pending`. |

Indexes: `(tenant_id)`, `(tenant_id, state, kind)`, `(tenant_id, created_at)`,
`approvals_requests_org` on `(tenant_id, org_id, created_at)`, and the unique
`approvals_requests_open_subject` on `(tenant_id, kind, subject)` of the pending rows.

## Rules

- **One guarded transition.** Every state change goes through one function. It updates the row
  only `WHERE id = <id> AND tenant_id = <tenant> AND state = <from>`. Of two reviewers that race,
  one wins. The other gets `approvals.transition.conflict` with the current state in the context.
  `TRANSITIONS` allows `pending` to `approved`, `rejected` or `cancelled`, and nothing else.
- **Apply in the transaction.** An approval opens a transaction, moves the row to `approved`, then
  runs `apply(payload, { db, actor, tenantId, request })`. `ctx.db` is that transaction. Write
  through it, so that a failure rolls back the write and the state change together.
- **Failed apply.** When `apply` throws, the transaction rolls back and the request stays
  `pending`. A summary of the error goes to `last_error`, and `review` throws
  `approvals.apply.failed` with the error as its cause. A later review can try again.
- **Error summary.** The raw error message can hold a credential, so the module never stores it
  and never puts it in its own error messages. The summary starts with the `LaunchwrightError`
  code, or else the error class name, then `: ` and the message. In the message, URL userinfo
  becomes `***@` and the query and fragment of each URL go away. The summary has at most 300
  characters. Only `cause` holds the raw error, on the server. The "error could not be stored"
  path and `approvals.audit.failed` use the same summary.
- **Payload.** `request` takes the JSON form of the payload and parses it with the kind's schema.
  The table stores that JSON form. Before `apply`, the schema parses the stored payload again, and
  `apply` gets the result. So the schema must accept its own JSON input: a `z.date()` field fails,
  a `z.coerce.date()` field works.
- **Permissions.** A reviewer needs `approvals.review` and the permission of the kind, in the
  tenant of the request (`approvals.denied` names the missing leaf). The module that defines a kind
  registers its leaf with `PERMISSIONS`. Boot fails with `approvals.kind.permission` when no module
  registers it.
- **No self-review.** The requester cannot review their own request (`approvals.review.self`),
  unless `approvals.allowSelfReview` is true. A `system` actor is not checked.
- **Tenant scope.** Each read and write goes through `scopedQuery` with `actor.tenantId` or the
  given tenant. A request of another tenant is `approvals.request.not-found`.
- **Audit.** Each change writes one row through `AUDIT`: action `approvals.request`,
  `approvals.approve`, `approvals.reject` or `approvals.cancel`, entity `approvals.request`, the
  request as `before` and `after`, and `meta.kind`. A failed `apply` writes no audit row. The
  audit row goes in the transaction of the change. When it fails, the change rolls back and the
  call throws `approvals.audit.failed`.
- `request` does not check a permission. The endpoint or the module that files the request does.
- **Reads.** `get`, `list` and `pendingCount` take the acting `Actor` and read `actor.tenantId`.
  An actor with `approvals.read` in that tenant sees every request of it. An actor without it
  sees only the requests they made (`requested_by = actor.userId`) in `get` and `list`.
  `pendingCount` without `approvals.read` throws `approvals.forbidden`. Without `kinds`,
  `pendingCount` counts only the registered kinds whose review permission the actor holds, so the
  badge shows the requests that the actor can act on. Give `kinds` to count other kinds.

Error codes: `approvals.kind.malformed`, `approvals.kind.permission`, `approvals.kind.exists`,
`approvals.kind.unknown`, `approvals.payload.json`, `approvals.payload.invalid`,
`approvals.request.insert`, `approvals.request.not-found`, `approvals.forbidden`, `approvals.review.decision`,
`approvals.review.self`, `approvals.denied`, `approvals.cancel.denied`,
`approvals.transition.invalid`, `approvals.transition.conflict`, `approvals.apply.failed`,
`approvals.audit.failed`, `approvals.list.offset`, `approvals.list.state`, `approvals.kind.org`,
`approvals.request.open`, `approvals.input.invalid`, `approvals.withdraw.unsupported`, `approvals.kind.keep_open`,
`approvals.held.conflict`, `approvals.reject.capability`. A page limit outside 1 to
`maxLimit` throws `db.page.invalid`.

## Console

`@launchwrighthq/approvals/console` gives the extension `approvalsConsole` and the wire types
`ApprovalView`, `ApprovalPageView`, `ApprovalCountView` and `ApprovalKindView` (each with its zod
`...Schema`). The leaves come from `approvalsProvider`, so the extension adds no leaf.

| Route id | Method | Path | Leaf |
|---|---|---|---|
| `console.approvals.list` | GET | `/v1/console/approvals` | `approvals.read` |
| `console.approvals.count` | GET | `/v1/console/approvals/count` | `approvals.read` |
| `console.approvals.kinds` | GET | `/v1/console/approvals/kinds` | `console.enter` |
| `console.approvals.get` | GET | `/v1/console/approvals/:id` | `approvals.read` |
| `console.approvals.review` | POST | `/v1/console/approvals/:id/review` | `approvals.review` |

The list gives `{ rows, total }`, newest first. Its input is `state`, `kind`, `page` and
`pageSize` (default 25, max 200). The review goes through `review()`, so the reviewer also needs
the leaf of the kind, and the service writes the audit row. A refusal of the service answers
with its code: 403 for `approvals.review.self` and `approvals.denied`, 404 for
`approvals.request.not-found`, 400 for `approvals.input.invalid`, 409 for
`approvals.transition.conflict`, `approvals.held.conflict` and `approvals.reject.capability`.

The review body is `{ decision, reason?, input?, reviewedBy? }`. The page sends the `reviewedBy` that
it shows, so a reject of a pending request never takes back an approval that came in between. `input` goes to the `input` schema of the kind on
an approval. The read of one request adds `detail`, the answer of the kind's `load`. It is `null` for
a kind without `load`, for a kind that no module registers, and for a reader who does not hold the
permission of the kind. When the kind's `load` fails, for example on a payload of an older schema, the
answer is `detail: null` with `detailFailed: true`, and the log gets the warning
`approvals.detail_failed`.

```ts
consoleRoutes(app, { extensions: [approvalsConsole] });
```

## Config keys

Section `approvals`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `maxLimit` | integer | `200` | The largest page that `list` gives. |
| `defaultLimit` | integer | `50` | The page that `list` gives when the caller names no limit. |
| `summaryMax` | integer | `300` | The most characters of a stored error summary (`last_error`). |
| `allowSelfReview` | boolean | `false` | True lets a requester review their own request. |

A bad key fails `createApp` with `BootError` that names the key, for example `approvals.maxLimit`.
Without the `db`, `rbac` or `audit` provider, `createApp` fails with `kernel.provider.missing`.

## Drivers

The module has no driver kind.

## Example

```ts
import { APPROVALS, defineApprovalKind } from '@launchwrighthq/approvals';
import { provider, z } from '@launchwrighthq/kernel';
import { definePermissions, PERMISSIONS } from '@launchwrighthq/rbac';

const sendBroadcast = defineApprovalKind({
  kind: 'broadcasts.send',
  schema: z.object({ broadcastId: z.string().uuid() }),
  permission: 'broadcasts.approve',
  async apply(payload, ctx) {
    // Write through ctx.db: it is the transaction of the state change.
    await ctx.db.update(broadcasts).set({ status: 'queued' }).where(eq(broadcasts.id, payload.broadcastId));
  },
});

export default provider({
  name: 'broadcasts',
  requires: ['approvals'],
  register(app) {
    app.get(PERMISSIONS).register(definePermissions('broadcasts', ['approve']));
    app.get(APPROVALS).register(sendBroadcast);
  },
});

// A user files a request, and a reviewer approves it.
const approvals = app.get(APPROVALS);
const req = await approvals.request(sendBroadcast, { broadcastId }, actor);
await approvals.review(req.id, 'approve', reviewer, 'checked the copy');

// The console badge. The reviewer needs approvals.read.
const count = await approvals.pendingCount(reviewer);
```

## User data

`approvals_requests` holds user ids in `requested_by` and `reviewed_by`, and no personal
column. `payload` is the parsed payload of the kind: the module that defines the kind owns what it
holds.

## Tests

```bash
pnpm --filter @launchwrighthq/approvals test
```

The unit tests run on PGlite, with the real `RbacStore` and `AuditService`. PGlite runs one
transaction at a time, so `ts/tests/integration/services/approvals.test.mts` runs two concurrent
approvals against the Postgres of `lw test` as well.

## Links

- Reference: [approvals](../../docs/site/reference/modules/approvals.md).
- Guide: [Approvals](../../docs/site/security/approvals.md).
