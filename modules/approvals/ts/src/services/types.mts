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
  reviewedBy: string | null;
  reason: string | null;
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
}

/** The filters of `list`. The tenant is `actor.tenantId`. Rows come newest first. */
export interface ApprovalFilter {
  state?: ApprovalState;
  kinds?: string[];
  requestedBy?: string;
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
  review(id: string, decision: ReviewDecision, actor: Actor, reason?: string, opts?: WriteOptions): Promise<ApprovalRequest>;
  /** Cancels a pending request. Only the requester can cancel. */
  cancel(id: string, actor: Actor, opts?: WriteOptions): Promise<ApprovalRequest>;
  /**
   * One request of `actor.tenantId`, or undefined. Without `approvals.read`, the actor sees only
   * a request they made.
   */
  get(actor: Actor, id: string): Promise<ApprovalRequest | undefined>;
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
