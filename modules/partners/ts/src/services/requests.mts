// The partner request queue: the kinds of request that a partner files, on the queue of
// `approvals`. A kind names its operator leaf, its partner leaf, its organisation (the partner) and
// its subject, so one request per kind and subject is open at most. `partners` reads the queue
// through `RequestQueue`, the part of `APPROVALS` that it calls, so the module needs no
// `approvals` package.
import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { Actor, z } from '@launchwrighthq/kernel';
import { type Named, NamedRegistry } from '@launchwrighthq/referrals';
import { partnerError } from './errors.mts';

export type RequestState = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** One request of the queue. */
export interface QueuedRequest {
  id: string;
  tenantId: string;
  kind: string;
  payload: unknown;
  state: RequestState;
  requestedBy: string;
  reviewedBy: string | null;
  reason: string | null;
  orgId: string | null;
  subject: string | null;
  lastError: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

/** What `apply`, `reject` and `load` of a kind get. */
export interface KindContext {
  db: Db;
  actor: Actor;
  tenantId: string;
  request: QueuedRequest;
  input?: unknown;
}

/** An approval kind of a partner request, in the shape that `APPROVALS.register` takes. */
export interface PartnerRequestKind<P = unknown> {
  readonly kind: string;
  readonly schema: z.ZodType<P>;
  /** The operator leaf that reviews the request. */
  readonly permission: string;
  /** The partner leaf that files the request, and withdraws it where the kind allows. */
  readonly orgLeaf: string;
  org(payload: P): string;
  subject(payload: P): string;
  readonly input?: z.ZodType;
  apply(payload: P, ctx: KindContext): Promise<void>;
  reject?(payload: P, ctx: KindContext): Promise<void>;
  withdraw?(payload: P, ctx: KindContext): Promise<void>;
  load?(payload: P, ctx: Omit<KindContext, 'actor'>): Promise<unknown>;
}

/** The filters of the queue. */
export interface QueueFilter {
  state?: RequestState;
  kinds?: string[];
  orgId?: string;
  limit?: number;
  offset?: number;
}

/** The part of `APPROVALS` that `partners` calls. */
export interface RequestQueue {
  register(kind: PartnerRequestKind<any>): void;
  request<P>(kind: string, payload: P, actor: Actor, opts?: WriteOptions): Promise<QueuedRequest>;
  review(id: string, decision: 'approve' | 'reject', actor: Actor, reason?: string, opts?: WriteOptions & { input?: unknown }): Promise<QueuedRequest>;
  withdraw(id: string, actor: Actor, opts?: WriteOptions & { org?: string }): Promise<QueuedRequest>;
  get(actor: Actor, id: string, opts?: { org?: string }): Promise<QueuedRequest | undefined>;
  list(actor: Actor, filter?: QueueFilter): Promise<QueuedRequest[]>;
  count(actor: Actor, filter?: Omit<QueueFilter, 'limit' | 'offset'>): Promise<number>;
  load(request: QueuedRequest): Promise<unknown>;
}

/** The registry entry of a partner request kind: the words of the queue and its leaves. */
export interface RequestKindEntry extends Named {
  /** The word of the queue, such as "Payout". */
  readonly label: string;
  readonly operatorLeaf: string;
  readonly partnerLeaf: string;
  /** True when the partner may withdraw an open request. */
  readonly withdraw: boolean;
}

/** The partner request kinds of an app. A later phase adds the bot, broadcast and landing kinds. */
export class RequestKindRegistry extends NamedRegistry<RequestKindEntry> {
  constructor() {
    super('request_kind', 'partners');
  }

  /** Adds a kind to the registry and to the queue. */
  add(queue: RequestQueue, kind: PartnerRequestKind<any>, label: string): void {
    this.register({ name: kind.kind, label, operatorLeaf: kind.permission, partnerLeaf: kind.orgLeaf, withdraw: kind.withdraw !== undefined });
    queue.register(kind);
  }

  /** The partner leaves of the kinds, each once. The withdraw route admits a holder of any one, then checks the leaf of the request. */
  partnerLeaves(): string[] {
    return [...new Set(this.list().map((k) => k.partnerLeaf))];
  }

  /** The kinds whose operator leaf `holds` admits. */
  reviewable(holds: (leaf: string) => boolean): string[] {
    return this.list()
      .filter((k) => holds(k.operatorLeaf))
      .map((k) => k.name);
  }
}

/**
 * Withdraws an open request of a partner. The caller needs the partner leaf of the kind. A kind
 * without withdraw answers 409 `partners.request.no_withdraw`.
 */
export async function withdrawRequest(queue: RequestQueue, kinds: RequestKindRegistry, req: QueuedRequest, partnerId: string, held: ReadonlySet<string>, actor: Actor): Promise<QueuedRequest> {
  const kind = kinds.find(req.kind);
  if (kind === undefined || req.orgId !== partnerId) throw partnerError(404, 'partners.request.unknown', `No request ${req.id}.`, { id: req.id });
  if (!held.has(kind.partnerLeaf)) throw partnerError(403, 'api.permission.denied', `This call needs the permission ${kind.partnerLeaf}`, { leaf: kind.partnerLeaf });
  if (!kind.withdraw) throw partnerError(409, 'partners.request.no_withdraw', `A ${kind.label} request cannot be withdrawn.`, { kind: kind.name });
  return queue.withdraw(req.id, actor, { org: partnerId });
}
