// The public types of the approval queue.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { Actor, z } from '@launchwrighthq/kernel';

export type { Actor };

/** The states of a request. `pending` is the only state that a request can leave. */
export type ApprovalState = 'pending' | 'approved' | 'rejected' | 'cancelled';

export type ReviewDecision = 'approve' | 'reject';

/** One stored request. */
export interface ApprovalRequest<P = unknown> {
  id: string;
  tenantId: string;
  kind: string;
  payload: P;
  state: ApprovalState;
  requestedBy: string;
  /** The reviewer. Set on a `pending` request of a `keepOpen` kind: approved, and open until `close` or a rejection. */
  reviewedBy: string | null;
  reason: string | null;
  /** The organisation of the request, such as a partner id, from the kind's `org`. Null without one. */
  orgId: string | null;
  /** The subject of the request, from the kind's `subject`. A kind and subject have one pending request at most. */
  subject: string | null;
  /**
   * A summary of the last failed `apply`: the error code or class name, then the message with
   * URL userinfo masked and URL queries removed, at most 300 characters. Null after an approval.
   */
  lastError: string | null;
  lastErrorAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  decidedAt: Date | null;
}

/** What `apply` gets besides the payload. */
export interface ApplyContext {
  /** The transaction of the state change. Write through it, so a failure rolls back both. */
  db: Db;
  /** The reviewer. */
  actor: Actor;
  tenantId: string;
  /** The request, already in state `approved` inside the transaction. */
  request: ApprovalRequest;
  /** The input of the reviewer, after the kind's `input` schema parsed it. Undefined for a kind without one. */
  input?: unknown;
}

/** What `reject` and `withdraw` get besides the payload. `request` is in its new state already. */
export interface DecisionContext {
  /** The transaction of the state change. */
  db: Db;
  /** The reviewer of a rejection, or the person who withdraws. */
  actor: Actor;
  tenantId: string;
  request: ApprovalRequest;
}

/** What `load` gets besides the payload. */
export interface LoadContext {
  db: Db;
  tenantId: string;
  request: ApprovalRequest;
}

/** One kind of request. `defineApprovalKind` makes it. */
export interface ApprovalKind<P = unknown> {
  /** A dotted name, for example `broadcasts.send`. */
  readonly kind: string;
  /** Validates the payload at `request` and again before `apply`. */
  readonly schema: z.ZodType<P>;
  /** The leaf that a reviewer needs, in addition to `approvals.review`. */
  readonly permission: string;
  /** Runs the approved change, in the same transaction as the state change. */
  apply(payload: P, ctx: ApplyContext): Promise<void> | void;
  /** The leaf of the organisation side that files a request of this kind and withdraws it. */
  readonly orgLeaf?: string;
  /** The organisation of a request, such as a partner id. `list` filters by it. */
  org?(payload: P): string;
  /** The subject of a request. A second pending request of the same kind and subject is refused. */
  subject?(payload: P): string;
  /** The schema of the reviewer's input to an approval, such as a transaction hash. */
  readonly input?: z.ZodType;
  /**
   * Runs in the transaction of a rejection, for example to give an amount back. With `keepOpen`, the
   * request can be approved already, so this also takes back what `apply` did. Without `reject`, such an
   * approved request cannot be rejected (`approvals.reject.capability`). A throw keeps the request as
   * it was.
   */
  reject?(payload: P, ctx: DecisionContext): Promise<void> | void;
  /** Present when the requesting side may take a pending request back. Runs in the transaction of the withdraw. */
  withdraw?(payload: P, ctx: DecisionContext): Promise<void> | void;
  /** The detail that a reviewer reads before the decision. */
  load?(payload: P, ctx: LoadContext): Promise<unknown>;
  /**
   * True: an approval runs `apply` and records the reviewer, but the request stays `pending` (open)
   * until the requesting side calls `close` or a reviewer rejects it. A second approval of it is
   * refused. Needs `subject`.
   */
  readonly keepOpen?: boolean;
}

/** The options of `review`. */
export interface ReviewOptions extends WriteOptions {
  /** The reviewer's input of an approval. The kind's `input` schema parses it. */
  input?: unknown;
  /**
   * The `reviewedBy` of the request that the reviewer saw. When the stored one differs, the review is
   * refused with `approvals.held.conflict` or `approvals.transition.conflict`.
   */
  reviewedBy?: string | null;
}

/** The options of `withdraw`. */
export interface WithdrawOptions extends WriteOptions {
  /** The organisation that withdraws. A request of another organisation is not found. */
  org?: string;
}

/** The filters of `list`. The tenant is `actor.tenantId`. Rows come newest first. */
export interface ApprovalFilter {
  state?: ApprovalState;
  kinds?: string[];
  requestedBy?: string;
  /** The organisation of the requests. */
  orgId?: string;
  /** The subject of the requests. */
  subject?: string;
  /** Rows per page, 1 to `approvals.maxLimit`. Default 50. */
  limit?: number;
  offset?: number;
}

/** The approval queue and its kind registry. Bound under `APPROVALS`. */
export interface Approvals {
  /** Adds a kind. Throws `BootError('approvals.kind.exists')` for another kind with the same name. */
  register(kind: ApprovalKind<any>): void;
  /** Every registered kind, sorted by name. */
  kinds(): ApprovalKind[];
  /** Validates the payload with the kind's schema and stores a `pending` request in `actor.tenantId`. */
  request<P>(kind: string | ApprovalKind<P>, payload: P, actor: Actor, opts?: WriteOptions): Promise<ApprovalRequest<P>>;
  /**
   * Approves or rejects a pending request of `actor.tenantId`. The reviewer needs
   * `approvals.review` and the kind's permission. An approval runs `apply` in the transaction of
   * the state change. A failed `apply` leaves the request `pending`, stores the error and throws
   * `approvals.apply.failed`.
   */
  review(id: string, decision: ReviewDecision, actor: Actor, reason?: string, opts?: ReviewOptions): Promise<ApprovalRequest>;
  /** Cancels a pending request. Only the requester can cancel. */
  cancel(id: string, actor: Actor, opts?: WriteOptions): Promise<ApprovalRequest>;
  /**
   * Withdraws a pending request of a kind with `withdraw`, for its organisation side. The caller
   * checks the organisation leaf, as with `request`. Throws `approvals.withdraw.unsupported` for a
   * kind without `withdraw`.
   */
  withdraw(id: string, actor: Actor, opts?: WithdrawOptions): Promise<ApprovalRequest>;
  /**
   * Closes the approved open request of a `keepOpen` kind and subject in `actor.tenantId`: it
   * becomes `approved` and emits `approvals.request_approved`. Runs in `opts.tx` when given.
   * Undefined when no approved request of that kind and subject is open.
   */
  close(kind: string, subject: string, actor: Actor, opts?: WriteOptions): Promise<ApprovalRequest | undefined>;
  /** The review detail of a request from its kind's `load`, or null for a kind without one. */
  load(request: ApprovalRequest): Promise<unknown>;
  /**
   * One request of `actor.tenantId`, or undefined. Without `approvals.read`, the actor sees only
   * a request they made. With `org`, the actor sees each request of that organisation and no
   * other: the caller checks the organisation leaf, as with `request`.
   */
  get(actor: Actor, id: string, opts?: { org?: string }): Promise<ApprovalRequest | undefined>;
  /** Requests of `actor.tenantId`. Without `approvals.read`, only the requests the actor made. */
  list(actor: Actor, filter?: ApprovalFilter): Promise<ApprovalRequest[]>;
  /** The number of requests that `list` gives for the same filter, without `limit` and `offset`. */
  count(actor: Actor, filter?: Omit<ApprovalFilter, 'limit' | 'offset'>): Promise<number>;
  /**
   * The number of pending requests in `actor.tenantId`, for the console badge. Needs
   * `approvals.read`, else throws `approvals.forbidden`. Without `kinds`, it counts only the
   * registered kinds whose review permission the actor holds.
   */
  pendingCount(actor: Actor, kinds?: string[]): Promise<number>;
}
