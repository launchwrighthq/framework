// The approval queue: requests, review, cancel, and one guarded transition.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, isSqlState, pageWindow, scopedQuery, type ScopedQuery, SQLSTATE, tenantScope, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, type EventBus, type EventDef, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { RbacService } from '@launchwrighthq/rbac';
import { desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { type ApprovalsConfig, approvalsConfig } from '../config.mts';
import { requestApproved, requestCancelled, type RequestChangedPayload, requestCreated, requestRejected } from '../events.mts';
import { requests } from '../schema.mts';
import { changedReviewer, heldError, heldRow, holdRow, isHeld, keptError } from './held.mts';
import { KindRegistry } from './kinds.mts';
import type { Actor, ApprovalFilter, ApprovalKind, ApprovalRequest, Approvals, ApprovalState, ReviewDecision, ReviewOptions, WithdrawOptions } from './types.mts';

/** The services that the queue uses. The provider passes getters, so each one resolves on first use. */
export interface ApprovalDeps {
  readonly db: Db;
  readonly rbac: RbacService;
  readonly audit: AuditLog;
  /** The time source of `decidedAt` and `lastErrorAt`. Default: `systemClock`. */
  readonly clock?: Clock;
  /** The bus that gets the events of `events.mts` after each change commits. */
  readonly events?: Pick<EventBus, 'emit'>;
}

/** The allowed state changes. `pending` is the only state that a request can leave. */
export const TRANSITIONS: Readonly<Record<ApprovalState, readonly ApprovalState[]>> = Object.freeze({
  pending: Object.freeze(['approved', 'rejected', 'cancelled'] as const),
  approved: Object.freeze([]),
  rejected: Object.freeze([]),
  cancelled: Object.freeze([]),
});

/** The audit entity of a request. */
export const AUDIT_ENTITY = 'approvals.request';

const STATES = Object.keys(TRANSITIONS) as ApprovalState[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = typeof requests.$inferSelect;
type Changes = Partial<Pick<Row, 'reviewedBy' | 'reason' | 'lastError' | 'lastErrorAt'>>;

/** The request without the notice record, which only `RequestNotices` reads. */
function toRequest(row: Row): ApprovalRequest {
  const { noticesSent, ...request } = row;
  void noticesSent;
  return { ...request, state: row.state as ApprovalState };
}

function openRequest(kind: string, subject: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('approvals.request.open', `A pending request of kind "${kind}" for this subject exists already.`, {
    context: { kind, subject },
    ...(cause !== undefined ? { cause } : {}),
  });
}

function notFound(id: string, tenantId: string): LaunchwrightError {
  return new LaunchwrightError('approvals.request.not-found', `Approval request ${id} does not exist in this tenant.`, { context: { id, tenantId } });
}

/** A URL: scheme, optional userinfo (up to the last `@` of the authority), the rest, then query and fragment. */
const URL_PATTERN = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/?#]*@)?([^\s?#]*)(\?[^\s#]*)?(#\S*)?/gi;

/**
 * A short, safe form of an error, for `last_error` and for error messages. It starts with the
 * `LaunchwrightError` code or the error class name. In the message, URL userinfo becomes `***`,
 * and the query and the fragment of each URL go away. The result has at most `max` characters.
 */
export function summaryOf(error: unknown, max: number): string {
  const label = error instanceof LaunchwrightError ? error.code : error instanceof Error ? error.name || 'Error' : typeof error;
  const message = messageOf(error).replace(URL_PATTERN, (_url: string, scheme: string, userinfo: string | undefined, rest: string) => `${scheme}${userinfo ? '***@' : ''}${rest}`);
  const summary = `${label}: ${message}`;
  return summary.length <= max ? summary : `${summary.slice(0, max - 3)}...`;
}

/** The reviewer's input of an approval, parsed by the kind's `input`. A kind without one ignores it. */
function reviewInput(kind: ApprovalKind, request: ApprovalRequest, input: unknown): unknown {
  if (kind.input === undefined) return undefined;
  const parsed = kind.input.safeParse(input ?? {});
  if (parsed.success) return parsed.data;
  throw new LaunchwrightError('approvals.input.invalid', `The review input of approval request ${request.id} (kind "${kind.kind}") does not match its schema.`, {
    cause: parsed.error,
    context: { id: request.id, kind: kind.kind, issues: parsed.error.issues },
  });
}

/** The JSON form of a payload: what the table stores and what `apply` parses again. */
function jsonForm(kind: string, payload: unknown): unknown {
  try {
    const text = JSON.stringify(payload);
    if (text === undefined) throw new LaunchwrightError('approvals.payload.json', 'the payload has no JSON form');
    return JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('approvals.payload.json', `The payload of approval kind "${kind}" is not JSON: ${messageOf(cause)}`, { cause, context: { kind } });
  }
}

/** The approval queue on a `Db`. `approvalsProvider` binds it under `APPROVALS`. */
export class ApprovalService implements Approvals {
  protected readonly registry = new KindRegistry();

  constructor(
    protected readonly deps: ApprovalDeps,
    protected readonly cfg: ApprovalsConfig = approvalsConfig.parse({}),
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** Emits `event` for a request whose change commits in `tx`, and gives the request back. */
  protected async changed(event: EventDef<RequestChangedPayload>, r: ApprovalRequest, tx: Db): Promise<ApprovalRequest> {
    const { id: requestId, tenantId, kind, state, requestedBy, reviewedBy } = r;
    await this.deps.events?.emit(event, { requestId, tenantId, kind, state, requestedBy, reviewedBy }, { tx });
    return r;
  }

  register(kind: ApprovalKind<any>): void {
    this.registry.register(kind);
  }

  kinds(): ApprovalKind[] {
    return this.registry.all();
  }

  async request<P>(kind: string | ApprovalKind<P>, payload: P, actor: Actor, opts: WriteOptions = {}): Promise<ApprovalRequest<P>> {
    const def = this.registry.get(typeof kind === 'string' ? kind : kind.kind);
    const stored = jsonForm(def.kind, payload);
    const checked = def.schema.safeParse(stored);
    if (!checked.success) {
      throw new LaunchwrightError('approvals.payload.invalid', `The payload of approval kind "${def.kind}" does not match its schema.`, {
        cause: checked.error,
        context: { kind: def.kind, issues: checked.error.issues },
      });
    }
    const orgId = def.org?.(checked.data) ?? null;
    const subject = def.subject?.(checked.data) ?? null;
    const created = await (opts.tx ?? this.deps.db).transaction(async (tx) => {
      const table = this.table(tx, actor.tenantId);
      if (subject !== null && (await table.first(eq(requests.kind, def.kind), eq(requests.subject, subject), eq(requests.state, 'pending')))) throw openRequest(def.kind, subject);
      const [row] = await table.insert({ kind: def.kind, payload: stored, requestedBy: actor.userId, orgId, subject }).catch((cause: unknown) => {
        if (subject !== null && isSqlState(cause, SQLSTATE.uniqueViolation)) throw openRequest(def.kind, subject, cause);
        throw cause;
      });
      if (!row) throw new LaunchwrightError('approvals.request.insert', `The insert of an approval request of kind "${def.kind}" returned no row.`);
      const request = toRequest(row);
      await this.audit('approvals.request', actor, null, request, tx);
      return this.changed(requestCreated, request, tx);
    });
    return created as ApprovalRequest<P>;
  }

  async review(id: string, decision: ReviewDecision, actor: Actor, reason?: string, opts: ReviewOptions = {}): Promise<ApprovalRequest> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').review(id, decision, actor, reason, { ...opts, tx: undefined });
    if (decision !== 'approve' && decision !== 'reject') {
      throw new LaunchwrightError('approvals.review.decision', `A review decision is "approve" or "reject", not "${String(decision)}".`, { context: { id, decision } });
    }
    const before = await this.require(actor.tenantId, id);
    const kind = this.registry.get(before.kind);
    if (decision === 'approve' && isHeld(before)) throw heldError(before);
    if (opts.reviewedBy !== undefined && opts.reviewedBy !== before.reviewedBy) throw changedReviewer(before);
    await this.authorize(actor, kind, before);
    const changes: Changes = { reviewedBy: actor.userId, reason: reason ?? null };
    if (decision === 'approve') return this.approve(kind, before, actor, changes, reviewInput(kind, before, opts.input));
    if (isHeld(before) && kind.reject === undefined) throw keptError(before);
    return this.deps.db.transaction(async (tx) => {
      const after = await this.transition(tx, id, 'pending', 'rejected', actor, changes, [before.reviewedBy === null ? isNull(requests.reviewedBy) : eq(requests.reviewedBy, before.reviewedBy)]);
      await kind.reject?.(kind.schema.parse(after.payload), { db: tx, actor, tenantId: after.tenantId, request: after });
      await this.audit('approvals.reject', actor, before, after, tx);
      return this.changed(requestRejected, after, tx);
    });
  }

  async withdraw(id: string, actor: Actor, opts: WithdrawOptions = {}): Promise<ApprovalRequest> {
    const db = opts.tx ?? this.deps.db;
    const before = await this.require(actor.tenantId, id, db);
    if (opts.org !== undefined && before.orgId !== opts.org) throw notFound(id, actor.tenantId);
    const kind = this.registry.get(before.kind);
    if (kind.withdraw === undefined) {
      throw new LaunchwrightError('approvals.withdraw.unsupported', `A request of kind "${kind.kind}" cannot be withdrawn.`, { context: { id, kind: kind.kind } });
    }
    return db.transaction(async (tx) => {
      const after = await this.transition(tx, id, 'pending', 'cancelled', actor);
      await kind.withdraw?.(kind.schema.parse(after.payload), { db: tx, actor, tenantId: after.tenantId, request: after });
      await this.audit('approvals.withdraw', actor, before, after, tx);
      return this.changed(requestCancelled, after, tx);
    });
  }

  async close(kind: string, subject: string, actor: Actor, opts: WriteOptions = {}): Promise<ApprovalRequest | undefined> {
    const run = async (tx: Db): Promise<ApprovalRequest | undefined> => {
      const held = await heldRow(this.table(tx, actor.tenantId), kind, subject);
      if (!held) return undefined;
      const after = await this.transition(tx, held.id, 'pending', 'approved', actor);
      await this.audit('approvals.close', actor, toRequest(held), after, tx);
      return this.changed(requestApproved, after, tx);
    };
    return opts.tx ? run(opts.tx) : this.deps.db.transaction(run);
  }

  async load(request: ApprovalRequest): Promise<unknown> {
    const kind = this.registry.get(request.kind);
    if (kind.load === undefined) return null;
    return kind.load(kind.schema.parse(request.payload), { db: this.deps.db, tenantId: request.tenantId, request });
  }

  async cancel(id: string, actor: Actor, opts: WriteOptions = {}): Promise<ApprovalRequest> {
    const db = opts.tx ?? this.deps.db;
    const before = await this.require(actor.tenantId, id, db);
    if (before.requestedBy !== actor.userId) {
      throw new LaunchwrightError('approvals.cancel.denied', `Only the requester can cancel approval request ${id}.`, { context: { id, userId: actor.userId } });
    }
    return db.transaction(async (tx) => {
      const after = await this.transition(tx, id, 'pending', 'cancelled', actor);
      await this.audit('approvals.cancel', actor, before, after, tx);
      return this.changed(requestCancelled, after, tx);
    });
  }

  async get(actor: Actor, id: string, opts: { org?: string } = {}): Promise<ApprovalRequest | undefined> {
    const found = await this.find(actor.tenantId, id);
    if (found && opts.org !== undefined) return found.orgId === opts.org ? found : undefined;
    if (!found || found.requestedBy === actor.userId || (await this.canRead(actor))) return found;
    return undefined;
  }

  async list(actor: Actor, filter: ApprovalFilter = {}): Promise<ApprovalRequest[]> {
    const { limit } = pageWindow(filter.limit === undefined ? {} : { pageSize: filter.limit }, { max: this.cfg.maxLimit, size: this.cfg.defaultLimit });
    const offset = filter.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0) {
      throw new LaunchwrightError('approvals.list.offset', 'The approvals page offset must be an integer of 0 or more.', { context: { offset } });
    }
    const table = this.table(this.deps.db, actor.tenantId);
    const conditions = await this.conditions(actor, filter);
    if (conditions === undefined) return [];
    const rows = await this.deps.db
      .select()
      .from(requests)
      .where(table.where(...conditions))
      .orderBy(desc(requests.createdAt), desc(requests.id))
      .limit(limit)
      .offset(offset);
    return rows.map(toRequest);
  }

  async count(actor: Actor, filter: Omit<ApprovalFilter, 'limit' | 'offset'> = {}): Promise<number> {
    const table = this.table(this.deps.db, actor.tenantId);
    const conditions = await this.conditions(actor, filter);
    return conditions === undefined ? 0 : table.count(...conditions);
  }

  async pendingCount(actor: Actor, kinds?: string[]): Promise<number> {
    const table = this.table(this.deps.db, actor.tenantId);
    if (!(await this.canRead(actor))) {
      throw new LaunchwrightError('approvals.forbidden', 'Counting approval requests needs permission "approvals.read".', {
        context: { userId: actor.userId, permission: 'approvals.read' },
      });
    }
    const counted = kinds ?? (await this.registry.reviewable((permission) => this.deps.rbac.can(actor, permission, actor.tenantId)));
    if (counted.length === 0) return 0;
    return table.count(eq(requests.state, 'pending'), inArray(requests.kind, counted));
  }

  /**
   * The one guarded state change. A compare-and-set on `state`: the update matches only while
   * the row is still in `from`. So of two reviewers that race, one wins, and the other gets
   * `approvals.transition.conflict`. A change that `TRANSITIONS` does not allow throws
   * `approvals.transition.invalid`. `only` adds conditions on the row.
   */
  protected async transition(db: Db, id: string, from: ApprovalState, to: ApprovalState, actor: Actor, changes: Changes = {}, only: SQL[] = []): Promise<ApprovalRequest> {
    if (!TRANSITIONS[from]?.includes(to)) {
      throw new LaunchwrightError('approvals.transition.invalid', `An approval request cannot go from "${from}" to "${to}".`, { context: { id, from, to } });
    }
    const table = this.table(db, actor.tenantId);
    const [row] = await table.update({ ...changes, state: to, decidedAt: this.now() }, eq(requests.id, id), eq(requests.state, from), ...only);
    if (row) return toRequest(row);
    const found = await table.first(eq(requests.id, id));
    if (!found) throw notFound(id, actor.tenantId);
    if (found.state === from) throw changedReviewer(toRequest(found));
    throw new LaunchwrightError('approvals.transition.conflict', `Approval request ${id} is "${found.state}", not "${from}". Another change came first.`, {
      context: { id, from, to, state: found.state },
    });
  }

  /**
   * Moves the request to `approved`, runs `apply`, writes the audit row and emits in one transaction. When
   * `apply` throws, the transaction rolls back, the request stays `pending` with a safe summary of
   * the error in `last_error`, and this throws `approvals.apply.failed`. Only `cause` holds the raw
   * error. A failed audit row rolls back too, and throws `approvals.audit.failed`.
   */
  protected async approve(kind: ApprovalKind, before: ApprovalRequest, actor: Actor, changes: Changes, input: unknown): Promise<ApprovalRequest> {
    const id = before.id;
    let applying = false;
    try {
      return await this.deps.db.transaction(async (tx) => {
        const recorded = { ...changes, lastError: null, lastErrorAt: null };
        const approved = kind.keepOpen === true ? toRequest(await holdRow(this.table(tx, actor.tenantId), id, recorded)) : await this.transition(tx, id, 'pending', 'approved', actor, recorded);
        applying = true;
        const payload = kind.schema.parse(approved.payload);
        await kind.apply(payload, { db: tx, actor, tenantId: approved.tenantId, request: approved, ...(input !== undefined ? { input } : {}) });
        applying = false;
        await this.audit('approvals.approve', actor, before, approved, tx);
        return kind.keepOpen === true ? approved : this.changed(requestApproved, approved, tx);
      });
    } catch (cause) {
      if (!applying) throw cause;
      const error = summaryOf(cause, this.cfg.summaryMax);
      try {
        await this.table(this.deps.db, actor.tenantId).update({ lastError: error, lastErrorAt: this.now() }, eq(requests.id, id), eq(requests.state, 'pending'));
      } catch (recordCause) {
        throw new LaunchwrightError('approvals.apply.failed', `Apply of approval request ${id} failed (${error}), and the error could not be stored: ${summaryOf(recordCause, this.cfg.summaryMax)}`, {
          cause: new AggregateError([cause, recordCause]),
          context: { id, kind: kind.kind },
        });
      }
      throw new LaunchwrightError('approvals.apply.failed', `Apply of approval request ${id} (kind "${kind.kind}") failed. The request stays pending: ${error}`, {
        cause,
        context: { id, kind: kind.kind },
      });
    }
  }

  /** The reviewer needs `approvals.review` and the kind's permission, and is not the requester unless config allows it. */
  protected async authorize(actor: Actor, kind: ApprovalKind, request: ApprovalRequest): Promise<void> {
    if (!this.cfg.allowSelfReview && actor.via !== 'system' && request.requestedBy === actor.userId) {
      throw new LaunchwrightError('approvals.review.self', `The requester cannot review their own approval request ${request.id}.`, {
        context: { id: request.id, userId: actor.userId },
      });
    }
    for (const permission of ['approvals.review', kind.permission]) {
      if (!(await this.deps.rbac.can(actor, permission, request.tenantId))) {
        throw new LaunchwrightError('approvals.denied', `Reviewing approval request ${request.id} needs permission "${permission}".`, {
          context: { id: request.id, kind: kind.kind, permission },
        });
      }
    }
  }

  /**
   * The conditions of a filter for `list` and `count`, or undefined when no row can match (an
   * empty `kinds`). Without `approvals.read`, only the requests the actor made match.
   */
  protected async conditions(actor: Actor, filter: Omit<ApprovalFilter, 'limit' | 'offset'>): Promise<SQL[] | undefined> {
    if (filter.state !== undefined && !STATES.includes(filter.state)) {
      throw new LaunchwrightError('approvals.list.state', `An approval state is one of ${STATES.join(', ')}.`, { context: { state: filter.state } });
    }
    if (filter.kinds?.length === 0) return undefined;
    const conditions: SQL[] = [];
    if (!(await this.canRead(actor))) conditions.push(eq(requests.requestedBy, actor.userId));
    if (filter.state !== undefined) conditions.push(eq(requests.state, filter.state));
    if (filter.kinds !== undefined) conditions.push(inArray(requests.kind, filter.kinds));
    if (filter.requestedBy !== undefined) conditions.push(eq(requests.requestedBy, filter.requestedBy));
    if (filter.orgId !== undefined) conditions.push(eq(requests.orgId, filter.orgId));
    if (filter.subject !== undefined) conditions.push(eq(requests.subject, filter.subject));
    return conditions;
  }

  /** The request, or `approvals.request.not-found`. */
  protected async require(tenantId: string, id: string, db: Db = this.deps.db): Promise<ApprovalRequest> {
    const found = await this.find(tenantId, id, db);
    if (!found) throw notFound(id, tenantId);
    return found;
  }

  /** One request of a tenant, without a permission check. */
  protected async find(tenantId: string, id: string, db: Db = this.deps.db): Promise<ApprovalRequest | undefined> {
    const table = this.table(db, tenantId);
    if (!UUID.test(id)) return undefined;
    const row = await table.first(eq(requests.id, id));
    return row ? toRequest(row) : undefined;
  }

  /** True when the actor holds `approvals.read` in their tenant, so sees every request of it. */
  protected async canRead(actor: Actor): Promise<boolean> {
    return this.deps.rbac.can(actor, 'approvals.read', actor.tenantId);
  }

  protected table(db: Db, tenantId: string): ScopedQuery<typeof requests> {
    return scopedQuery(db, requests, tenantScope(tenantId));
  }

  /** One audit row per state change, in `db`, the transaction of the change. A failure here rolls the change back. */
  protected async audit(action: string, actor: Actor, before: ApprovalRequest | null, after: ApprovalRequest, db: Db = this.deps.db): Promise<void> {
    try {
      await this.deps.audit.record({ actor, action, entity: AUDIT_ENTITY, entityId: after.id, before, after, tenantId: after.tenantId, meta: { kind: after.kind } }, { db });
    } catch (cause) {
      throw new LaunchwrightError('approvals.audit.failed', `The audit row of approval request ${after.id} failed, so the request stays as it was: ${summaryOf(cause, this.cfg.summaryMax)}`, {
        cause,
        context: { id: after.id, action },
      });
    }
  }
}
