// Entitlements: a user or an org holds a feature, from a source, until a time.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, pageWindow, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { Actor } from '@launchwrighthq/rbac';
import { and, asc, desc, eq, gt, isNull, lte, or, type SQL } from 'drizzle-orm';
import { type EntitlementRow, entitlements } from '../schema.mts';
import { afterRunning, type EntitlementWindow, lockGrant } from './entitlement-window.mts';

/** Who holds an entitlement: a user or an org of one tenant. */
export interface Subject {
  tenantId: string;
  type: 'user' | 'org';
  id: string;
}

export type EntitlementSource = 'order' | 'subscription' | 'manual';

export interface Entitlement {
  id: string;
  subject: Subject;
  feature: string;
  source: EntitlementSource;
  sourceRef: string | null;
  validFrom: Date;
  /** Null: the entitlement does not end. */
  validUntil: Date | null;
  revokedAt: Date | null;
  /** Facts of the product. The framework stores them and reads none. */
  metadata: Record<string, unknown> | null;
}

export interface GrantInput {
  subject: Subject;
  feature: string;
  /** Default `manual`. */
  source?: EntitlementSource;
  sourceRef?: string | null;
  validFrom?: Date;
  validUntil?: Date | null;
  /**
   * `running`: the grant follows the rows of the same subject and feature that have not ended. It
   * starts at their end and keeps its length. It starts at `validFrom` when no row overlaps it, or
   * when a row has no end.
   */
  after?: 'running';
  /**
   * True: a second grant of the same tenant, feature, source and `sourceRef` adds nothing and returns
   * the first row, also when that row is revoked or belongs to another subject. Needs `sourceRef`.
   */
  once?: boolean;
  metadata?: Record<string, unknown> | null;
  /** When set, the grant writes an audit row with this actor. */
  actor?: Actor;
}

export interface RevokeInput {
  subject: Subject;
  feature: string;
  /** Only rows of this source (and ref). Absent: every row of the feature that has not ended. */
  source?: EntitlementSource;
  sourceRef?: string;
  actor?: Actor;
}

export interface EntitlementFilter {
  /** Only the rows of this subject. */
  subject?: { type: Subject['type']; id: string };
  feature?: string;
  /** 1 to 200, default 50. */
  limit?: number;
  offset?: number;
}

export interface EntitlementDeps {
  readonly db: Db;
  readonly audit?: AuditLog;
  /** The time source. Default: `systemClock`. The provider binds `CLOCK`. */
  readonly clock?: Clock;
}

/** A feature name: lower case, digits, `.`, `_`, `:` and `-`, up to 100 characters. */
export const FEATURE = /^[a-z][a-z0-9_.:-]{0,99}$/;
const SUBJECT_TYPES = new Set(['user', 'org']);

/** The page size limits of the `limit` of a service list filter: 1 to 200, default 50. */
export const LIST_LIMITS = { size: 50 } as const;

export function checkSubject(subject: Subject): void {
  if (!SUBJECT_TYPES.has(subject.type) || typeof subject.id !== 'string' || subject.id === '') {
    throw new LaunchwrightError('payments.subject.invalid', 'A subject is { tenantId, type: "user" | "org", id }.', { context: { type: subject.type } });
  }
}

export function checkFeature(feature: string): void {
  if (!FEATURE.test(feature)) {
    throw new LaunchwrightError('payments.feature.invalid', `Feature "${feature}" is invalid. Use lower case letters, digits, ".", "_", ":" and "-".`, { context: { feature } });
  }
}

function toEntitlement(row: EntitlementRow): Entitlement {
  return {
    id: row.id,
    subject: { tenantId: row.tenantId, type: row.subjectType as Subject['type'], id: row.subjectId },
    feature: row.feature,
    source: row.source as EntitlementSource,
    sourceRef: row.sourceRef,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    revokedAt: row.revokedAt,
    metadata: row.metadata,
  };
}

/** The condition of an entitlement that is in force at `at`. */
function activeAt(at: Date): SQL {
  return and(lte(entitlements.validFrom, at), openAt(at)) as SQL;
}

/** The condition of an entitlement that is in force at `at`, or starts later. */
function openAt(at: Date): SQL {
  return and(isNull(entitlements.revokedAt), or(isNull(entitlements.validUntil), gt(entitlements.validUntil, at))) as SQL;
}

/** The entitlement store. `paymentsProvider` binds it as `ENTITLEMENTS`. */
export class EntitlementService {
  constructor(protected readonly deps: EntitlementDeps) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Adds one entitlement row, or returns the first one with `once`. With `actor`, the row and its
   * audit row commit in one transaction. `after` and `once` hold a lock until the transaction ends.
   */
  async grant(input: GrantInput, db: Db = this.deps.db): Promise<Entitlement> {
    checkSubject(input.subject);
    checkFeature(input.feature);
    const validFrom = input.validFrom ?? this.now();
    if (input.validUntil && input.validUntil.getTime() <= validFrom.getTime()) {
      throw new LaunchwrightError('payments.entitlement.window', `The entitlement of "${input.feature}" must end after it starts.`, { context: { feature: input.feature } });
    }
    if (input.once && !input.sourceRef) {
      throw new LaunchwrightError('payments.entitlement.once', `A grant of "${input.feature}" with "once" needs a sourceRef.`, { context: { feature: input.feature } });
    }
    const write = async (tx: Db): Promise<Entitlement> => {
      const first = input.once ? await this.firstOfSource(tx, input) : undefined;
      if (first) return first;
      const wanted = { validFrom, validUntil: input.validUntil ?? null };
      const window = input.after === 'running' ? await this.followRunning(tx, input, wanted) : wanted;
      const [row] = await this.table(tx, input.subject.tenantId).insert({
        subjectType: input.subject.type,
        subjectId: input.subject.id,
        feature: input.feature,
        source: input.source ?? 'manual',
        sourceRef: input.sourceRef ?? null,
        ...window,
        metadata: input.metadata ?? null,
      });
      if (!row) throw new LaunchwrightError('payments.entitlement.insert', `The insert of entitlement "${input.feature}" returned no row.`);
      const granted = toEntitlement(row);
      if (input.actor) await this.audit(input.actor, 'payments.entitlement.grant', null, granted, tx);
      return granted;
    };
    return input.once || input.after || (input.actor && this.deps.audit) ? db.transaction(write) : write(db);
  }

  /** Ends the rows of a feature now: the active ones, and those that start later. Returns the count. With `actor`, the rows and their audit rows commit in one transaction. */
  async revoke(input: RevokeInput, db: Db = this.deps.db): Promise<number> {
    checkSubject(input.subject);
    checkFeature(input.feature);
    const now = this.now();
    const conditions = [this.ofSubject(input.subject), eq(entitlements.feature, input.feature), openAt(now)];
    if (input.source) conditions.push(eq(entitlements.source, input.source));
    if (input.sourceRef) conditions.push(eq(entitlements.sourceRef, input.sourceRef));
    const write = async (tx: Db): Promise<number> => {
      const rows = await this.table(tx, input.subject.tenantId).update({ revokedAt: now }, ...conditions);
      if (input.actor) for (const row of rows) await this.audit(input.actor, 'payments.entitlement.revoke', null, toEntitlement(row), tx);
      return rows.length;
    };
    return input.actor && this.deps.audit ? db.transaction(write) : write(db);
  }

  /** True when the subject holds the feature now. */
  async has(subject: Subject, feature: string, at: Date = this.now()): Promise<boolean> {
    checkSubject(subject);
    checkFeature(feature);
    return (await this.table(this.deps.db, subject.tenantId).count(this.ofSubject(subject), eq(entitlements.feature, feature), activeAt(at))) > 0;
  }

  /** The entitlements that the subject holds now, by feature then start. */
  async list(subject: Subject, at: Date = this.now()): Promise<Entitlement[]> {
    checkSubject(subject);
    const scope = tenantScope(subject.tenantId);
    const rows = await this.deps.db
      .select()
      .from(entitlements)
      .where(and(scope.of(entitlements), this.ofSubject(subject), activeAt(at)))
      .orderBy(asc(entitlements.feature), asc(entitlements.validFrom));
    return rows.map(toEntitlement);
  }

  /**
   * Every entitlement row of a tenant, newest `validFrom` first: active, ended and revoked. Returns one page and
   * the count of all rows that match the filter. The caller checks `payments.read`.
   */
  async page(tenantId: string, filter: EntitlementFilter = {}): Promise<{ rows: Entitlement[]; total: number }> {
    const { limit } = pageWindow(filter.limit === undefined ? {} : { pageSize: filter.limit }, LIST_LIMITS);
    const conditions: SQL[] = [];
    if (filter.subject) conditions.push(this.ofSubject({ tenantId, ...filter.subject }));
    if (filter.feature) conditions.push(eq(entitlements.feature, filter.feature));
    const rows = await this.deps.db
      .select()
      .from(entitlements)
      .where(and(tenantScope(tenantId).of(entitlements), ...conditions))
      .orderBy(desc(entitlements.validFrom), desc(entitlements.createdAt), desc(entitlements.id))
      .limit(limit)
      .offset(filter.offset ?? 0);
    const total = await this.table(this.deps.db, tenantId).count(...conditions);
    return { rows: rows.map(toEntitlement), total };
  }

  /**
   * Sets the end of every feature row of one order (`source_ref`) in `db`. With `extendOnly`, a row
   * only moves later, so an old event that arrives late cannot shorten a period. Inserts a row for
   * a feature that has none. Used for subscription periods.
   */
  async setUntil(
    db: Db,
    subject: Subject,
    features: readonly string[],
    source: EntitlementSource,
    sourceRef: string,
    validUntil: Date | null,
    opts: { extendOnly?: boolean } = {},
  ): Promise<void> {
    const table = this.table(db, subject.tenantId);
    for (const feature of features) {
      const rows = await table.select(eq(entitlements.sourceRef, sourceRef), eq(entitlements.source, source), eq(entitlements.feature, feature));
      if (rows.length === 0) {
        if (validUntil === null || validUntil.getTime() > this.now().getTime()) await this.grant({ subject, feature, source, sourceRef, validUntil }, db);
        continue;
      }
      for (const row of rows) {
        const later = validUntil === null || row.validUntil === null || validUntil.getTime() > row.validUntil.getTime();
        if (opts.extendOnly && !later) continue;
        await table.update({ validUntil, revokedAt: null }, eq(entitlements.id, row.id));
      }
    }
  }

  /** Ends every active row of one source ref at `at`. Returns the count. */
  async endSource(db: Db, tenantId: string, sourceRef: string, at: Date): Promise<number> {
    const rows = await this.table(db, tenantId).update(
      { validUntil: at },
      eq(entitlements.sourceRef, sourceRef),
      isNull(entitlements.revokedAt),
      or(isNull(entitlements.validUntil), gt(entitlements.validUntil, at)) as SQL,
    );
    return rows.length;
  }

  /** Ends every active row of one source ref now, as a revoke. Returns the count. */
  async revokeSource(db: Db, tenantId: string, sourceRef: string): Promise<number> {
    const rows = await this.table(db, tenantId).update({ revokedAt: this.now() }, eq(entitlements.sourceRef, sourceRef), isNull(entitlements.revokedAt));
    return rows.length;
  }

  /** The first row of the source reference of `input`, under the lock of that reference. */
  protected async firstOfSource(tx: Db, input: GrantInput): Promise<Entitlement | undefined> {
    const { tenantId } = input.subject;
    const source = input.source ?? 'manual';
    const sourceRef = input.sourceRef as string;
    await lockGrant(tx, 'once', [tenantId, input.feature, source, sourceRef]);
    const [row] = await tx
      .select()
      .from(entitlements)
      .where(and(tenantScope(tenantId).of(entitlements), eq(entitlements.source, source), eq(entitlements.sourceRef, sourceRef), eq(entitlements.feature, input.feature)))
      .orderBy(asc(entitlements.createdAt), asc(entitlements.id))
      .limit(1);
    return row && toEntitlement(row);
  }

  /** `wanted` moved after the rows of the subject and the feature, under the lock of both. */
  protected async followRunning(tx: Db, input: GrantInput, wanted: EntitlementWindow): Promise<EntitlementWindow> {
    const { subject, feature } = input;
    await lockGrant(tx, 'running', [subject.tenantId, subject.type, subject.id, feature]);
    const rows = await tx
      .select({ validFrom: entitlements.validFrom, validUntil: entitlements.validUntil })
      .from(entitlements)
      .where(and(tenantScope(subject.tenantId).of(entitlements), this.ofSubject(subject), eq(entitlements.feature, feature), openAt(wanted.validFrom)))
      .orderBy(asc(entitlements.validFrom));
    return afterRunning(wanted, rows);
  }

  protected ofSubject(subject: Subject): SQL {
    return and(eq(entitlements.subjectType, subject.type), eq(entitlements.subjectId, subject.id)) as SQL;
  }

  protected table(db: Db, tenantId: string) {
    return scopedQuery(db, entitlements, tenantScope(tenantId));
  }

  /** One audit row in `db`, the transaction of the change, so a failed row rolls the change back. */
  protected async audit(actor: Actor, action: string, before: Entitlement | null, after: Entitlement, db: Db = this.deps.db): Promise<void> {
    if (!this.deps.audit) return;
    try {
      await this.deps.audit.record({ actor, action, entity: 'payments.entitlement', entityId: after.id, before, after, tenantId: after.subject.tenantId, meta: { feature: after.feature } }, { db });
    } catch (cause) {
      throw new LaunchwrightError('payments.audit.failed', `The audit row of entitlement ${after.id} failed, so the change is not stored.`, { cause, context: { id: after.id, action } });
    }
  }
}
