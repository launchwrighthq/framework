import type { Db, WriteOptions } from '@launchwrighthq/db';
import type { Actor, ActorVia } from '@launchwrighthq/kernel';
// The public types of the audit log.

/** The channel of a write: `ActorVia` of the kernel. */
export type AuditVia = ActorVia;

/**
 * Who acts: `Actor` of the kernel. During impersonation, `userId` is the impersonated user and
 * `impersonatorId` is the real user.
 */
export type { Actor };

/** One audit write. */
export interface AuditRecordInput {
  actor: Actor;
  /** A dotted verb, for example `notes.publish`. */
  action: string;
  /** What changed. Absent or null for a row with no entity, such as a system event. */
  entity?: string | null;
  entityId?: string | null | undefined;
  /** The state before the write. Null or undefined for a create. */
  before: unknown;
  /** The state after the write. Null or undefined for a delete. */
  after: unknown;
  /** The tenant whose data changed. */
  tenantId: string;
  /** The channel. When absent, `actor.via` applies. */
  via?: AuditVia;
  meta?: Record<string, unknown>;
  /** The reason the actor gave. Stored as it is, not redacted. */
  reason?: string | null;
  /** The client address of the request. */
  ip?: string | null;
}

/** One stored audit row. */
export interface AuditEntry {
  id: string;
  tenantId: string;
  at: Date;
  actorId: string;
  impersonatorId: string | null;
  via: AuditVia | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  /** The changed keys before the write, redacted. */
  before: unknown;
  /** The changed keys after the write, redacted. */
  after: unknown;
  meta: Record<string, unknown> | null;
  reason: string | null;
  ip: string | null;
}

/** A column that `query` sorts by: `actor` is the actor user id. `entity` puts a row with no entity first ascending. */
export type AuditSortField = 'at' | 'actor' | 'action' | 'entity';

/**
 * The order of the rows of `query` and `exportCsv`. A field name sorts by that field ascending,
 * and a leading `-` sorts descending. Rows with the same value follow by `(at, id)` in the same
 * direction. `desc` is `-at` and `asc` is `at`.
 */
export type AuditOrder = 'desc' | 'asc' | AuditSortField | `-${AuditSortField}`;

/** A field that `distinct` lists the values of. */
export type AuditDistinctField = 'actor' | 'action' | 'entity' | 'tenantId';

/** The options of `distinct`. */
export interface AuditDistinctQuery {
  /** The tenant whose rows give the values. Null reads the rows of every tenant, for an operator page. */
  tenantId: string | null;
  /** Keeps a value that holds the text, in any case. `%` and `_` match only themselves. */
  q?: string;
  /** The most values to give, 1 to `audit.maxLimit`. Default `audit.maxLimit`. */
  limit?: number;
}

/** The filters of `query`. `from` is included, `to` is excluded. */
export interface AuditQuery {
  tenantId: string;
  /** An actor user id. */
  actor?: string;
  entity?: string;
  entityId?: string;
  action?: string;
  from?: Date;
  to?: Date;
  /**
   * Text search: a row matches when `action`, `entity`, `entityId`, `actorId` or `reason`
   * holds the text, in any case. `%` and `_` match only themselves.
   */
  q?: string;
  /** `desc` (the default) gives the newest row first. See `AuditOrder`. */
  order?: AuditOrder;
  /** Rows per page, 1 to `audit.maxLimit`. */
  limit: number;
  /** The rows to skip before the page, for a page by number. Not with `cursor`. */
  offset?: number;
  /** The `nextCursor` of the previous page in the same order. Absent for the first page. */
  cursor?: string | null;
}

/** One page in the order of the query. `nextCursor` is null on the last page. */
export interface AuditPage {
  rows: AuditEntry[];
  nextCursor: string | null;
}

/** The filters of `exportCsv`: the filters of `query` without the page. */
export type AuditExportQuery = Omit<AuditQuery, 'limit' | 'offset' | 'cursor'>;

/** One column of `exportCsv`: the header cell and the cell of each row. Null is an empty cell. */
export interface AuditCsvColumn {
  name: string;
  value(row: AuditEntry): string | null;
}

/** The options of `exportCsv`. */
export interface AuditExportOptions {
  /** With an actor, an `audit.export` row records the filters and the row count. */
  actor?: Actor;
  ip?: string | null;
  /** The columns in their order. Absent: the columns of `CSV_HEADER`. */
  columns?: readonly AuditCsvColumn[];
}

/** The audit log. Append-only: it has no update or delete method. */
export interface AuditLog {
  /**
   * `opts.tx` writes through the caller's transaction, so the row commits with the change.
   * `opts.db` is the older name of `opts.tx`.
   */
  record(input: AuditRecordInput, opts?: WriteOptions & { db?: Db }): Promise<AuditEntry>;
  query(q: AuditQuery): Promise<AuditPage>;
  /** The count of the rows that match the filters of `q`, for a total and a page count. */
  count(q: Omit<AuditQuery, 'limit' | 'offset' | 'cursor' | 'order'>): Promise<number>;
  /** Each value of `field` once, in ascending order, for a filter list. Null values are left out. */
  distinct(field: AuditDistinctField, q: AuditDistinctQuery): Promise<string[]>;
  /**
   * The matching rows as CSV, in the order of `q.order`, with a formula guard on each cell. More than
   * `audit.exportMax` rows throw `audit.export.too-large`. With `actor`, an `audit.export` row
   * records the filters and the row count. `columns` replaces the columns of `CSV_HEADER`.
   */
  exportCsv(q: AuditExportQuery, opts?: AuditExportOptions): Promise<string>;
  /** Deletes the rows of every tenant older than `olderThan`, for retention jobs. Returns the count. */
  prune(olderThan: Date, opts?: WriteOptions): Promise<number>;
}
