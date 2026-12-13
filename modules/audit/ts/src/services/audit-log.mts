// The audit log on the `audit_log` table: append-only writes, keyset pages, retention.
import { type Db, pageWindow, scopedQuery, tenantScope, type WriteOptions } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redact } from '@launchwrighthq/secrets';
import { and, eq, getTableColumns, gte, ilike, isNotNull, lt, or, type SQL, sql } from 'drizzle-orm';
import type { AuditConfig } from '../config.mts';
import { auditLog } from '../schema.mts';
import { storedDiff, toJson } from './diff.mts';
import { after, cursorOf, orderBy, sortOf } from './sort.mts';
import type {
  AuditCsvColumn,
  AuditDistinctField,
  AuditDistinctQuery,
  AuditEntry,
  AuditExportOptions,
  AuditExportQuery,
  AuditLog,
  AuditPage,
  AuditQuery,
  AuditRecordInput,
  AuditVia,
} from './types.mts';

const VIAS: readonly AuditVia[] = ['session', 'api-key', 'mcp', 'system'];

const DISTINCT_COLUMNS = { actor: auditLog.actorId, action: auditLog.action, entity: auditLog.entity, tenantId: auditLog.tenantId } as const;

function required(value: string, field: string): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw new LaunchwrightError('audit.record.invalid', `An audit row needs a non-empty "${field}".`, { context: { field } });
  }
}

/** Null or absent stays null. Any other value must be a non-empty string. */
function optional(value: string | null | undefined, field: string): string | null {
  if (value === null || value === undefined) return null;
  required(value, field);
  return value;
}

function checkLimit(limit: number, maxLimit: number, what: string): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw new LaunchwrightError('audit.query.limit', `The audit ${what} limit must be an integer from 1 to ${maxLimit}.`, { context: { limit, maxLimit } });
  }
}

function checkOffset(q: AuditQuery): number {
  const offset = q.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) {
    throw new LaunchwrightError('audit.query.offset', 'The audit offset must be an integer of 0 or more.', { context: { offset } });
  }
  if (offset > 0 && q.cursor) {
    throw new LaunchwrightError('audit.query.offset', 'Pass an offset or a cursor, not both.', { context: { offset } });
  }
  return offset;
}

type Row = typeof auditLog.$inferSelect;

/** The header of `exportCsv`. */
export const CSV_HEADER = ['at', 'actor_id', 'impersonator_id', 'via', 'action', 'entity', 'entity_id', 'reason', 'ip', 'before', 'after', 'meta'] as const;

const json = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v));

/** The columns of `CSV_HEADER`. */
const DEFAULT_COLUMNS: readonly AuditCsvColumn[] = [
  { name: 'at', value: (r) => r.at.toISOString() },
  { name: 'actor_id', value: (r) => r.actorId },
  { name: 'impersonator_id', value: (r) => r.impersonatorId },
  { name: 'via', value: (r) => r.via },
  { name: 'action', value: (r) => r.action },
  { name: 'entity', value: (r) => r.entity },
  { name: 'entity_id', value: (r) => r.entityId },
  { name: 'reason', value: (r) => r.reason },
  { name: 'ip', value: (r) => r.ip },
  { name: 'before', value: (r) => json(r.before) },
  { name: 'after', value: (r) => json(r.after) },
  { name: 'meta', value: (r) => json(r.meta) },
];

/** Throws `audit.export.columns` for an empty column list or a column without a name. */
function checkColumns(columns: readonly AuditCsvColumn[]): void {
  const bad = columns.length === 0 || columns.some((c) => typeof c.name !== 'string' || c.name.length === 0 || typeof c.value !== 'function');
  if (bad) {
    throw new LaunchwrightError('audit.export.columns', 'The export columns must be one or more { name, value(row) } with a non-empty name.', { context: { columns: columns.length } });
  }
}

/**
 * One CSV cell. A value that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a
 * leading `'`, so a spreadsheet does not run it as a formula. A cell with `"`, `,` or a line
 * break is quoted. Null is an empty cell.
 */
export function csvCell(value: string | null): string {
  if (value === null) return '';
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The `ILIKE` pattern that finds `text` anywhere: `\`, `%` and `_` match only themselves. Python twin: `like_pattern`. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The SQL conditions of the filters of a query or an export. */
function filterOf(f: AuditExportQuery): SQL[] {
  const t = auditLog;
  const conditions: SQL[] = [];
  if (f.actor !== undefined) conditions.push(eq(t.actorId, f.actor));
  if (f.entity !== undefined) conditions.push(eq(t.entity, f.entity));
  if (f.entityId !== undefined) conditions.push(eq(t.entityId, f.entityId));
  if (f.action !== undefined) conditions.push(eq(t.action, f.action));
  if (f.from !== undefined) conditions.push(gte(t.at, f.from));
  if (f.to !== undefined) conditions.push(lt(t.at, f.to));
  if (f.q !== undefined && f.q !== '') {
    const pattern = likePattern(f.q);
    conditions.push(or(...[t.action, t.entity, t.entityId, t.actorId, t.reason].map((column) => ilike(column, pattern))) as SQL);
  }
  return conditions;
}

/** The filters that an `audit.export` row records in `meta`. */
function exportMeta(f: AuditExportQuery, rows: number): Record<string, unknown> {
  return {
    ...(f.actor !== undefined ? { actor: f.actor } : {}),
    ...(f.entity !== undefined ? { entity: f.entity } : {}),
    ...(f.entityId !== undefined ? { entityId: f.entityId } : {}),
    ...(f.action !== undefined ? { action: f.action } : {}),
    ...(f.from !== undefined ? { from: f.from.toISOString() } : {}),
    ...(f.to !== undefined ? { to: f.to.toISOString() } : {}),
    ...(f.q !== undefined && f.q !== '' ? { q: f.q } : {}),
    ...(f.order !== undefined ? { order: f.order } : {}),
    rows,
  };
}

function toEntry(row: Row): AuditEntry {
  return { ...row, via: row.via as AuditVia | null };
}

/** The `AuditLog` on a `Db`. `cfg.redact` adds keys to redact, `cfg.allow` exempts keys from the word rule. */
export class AuditService implements AuditLog {
  constructor(
    protected readonly db: Db,
    protected readonly cfg: Pick<AuditConfig, 'redact' | 'maxLimit'> & { exportMax?: number; allow?: readonly string[] } = { redact: [], maxLimit: 200 },
  ) {}

  async record(input: AuditRecordInput, opts?: WriteOptions & { db?: Db }): Promise<AuditEntry> {
    const db = opts?.tx ?? opts?.db ?? this.db;
    required(input.actor?.userId, 'actor.userId');
    required(input.action, 'action');
    const entity = optional(input.entity, 'entity');
    const entityId = optional(input.entityId, 'entityId');
    const via = input.via ?? input.actor.via ?? null;
    if (via !== null && !VIAS.includes(via)) {
      throw new LaunchwrightError('audit.record.invalid', `Audit "via" must be one of ${VIAS.join(', ')}.`, { context: { field: 'via', via } });
    }
    const allow = { allow: this.cfg.allow ?? [] };
    const diff = storedDiff(input.before, input.after, this.cfg.redact, allow);
    const meta = input.meta === undefined ? null : (redact(toJson(input.meta), this.cfg.redact, allow) as Record<string, unknown>);
    const [row] = await scopedQuery(db, auditLog, tenantScope(input.tenantId)).insert({
      actorId: input.actor.userId,
      impersonatorId: input.actor.impersonatorId ?? null,
      via,
      action: input.action,
      entity,
      entityId,
      before: diff.before,
      after: diff.after,
      meta,
      reason: input.reason ?? null,
      ip: input.ip ?? null,
    });
    if (!row) throw new LaunchwrightError('audit.record.failed', 'The audit insert returned no row.');
    return toEntry(row);
  }

  async query(q: AuditQuery): Promise<AuditPage> {
    pageWindow({ pageSize: q.limit }, { max: this.cfg.maxLimit });
    const offset = checkOffset(q);
    const t = auditLog;
    const sort = sortOf(q.order);
    const conditions = filterOf(q);
    if (q.cursor) conditions.push(after(sort, q.cursor));
    const where = scopedQuery(this.db, t, tenantScope(q.tenantId)).where(...conditions);
    const select = this.db
      .select({ ...getTableColumns(t), atText: sql<string>`${t.at}::text` })
      .from(t)
      .where(where)
      .orderBy(...orderBy(sort))
      .limit(q.limit + 1);
    const rows = offset > 0 ? await select.offset(offset) : await select;
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      rows: page.map(({ atText: _atText, ...row }) => toEntry(row)),
      nextCursor: rows.length > q.limit && last ? cursorOf(sort, last) : null,
    };
  }

  async count(q: Omit<AuditQuery, 'limit' | 'offset' | 'cursor' | 'order'>): Promise<number> {
    return scopedQuery(this.db, auditLog, tenantScope(q.tenantId)).count(...filterOf(q));
  }

  async distinct(field: AuditDistinctField, q: AuditDistinctQuery): Promise<string[]> {
    const column = Object.hasOwn(DISTINCT_COLUMNS, field) ? DISTINCT_COLUMNS[field] : undefined;
    if (column === undefined) {
      throw new LaunchwrightError('audit.distinct.field', `The audit distinct field must be one of ${Object.keys(DISTINCT_COLUMNS).join(', ')}.`, { context: { field } });
    }
    if (q.tenantId === undefined) {
      throw new LaunchwrightError('db.tenant.missing', 'distinct needs tenantId: a tenant id, or null for the rows of every tenant.');
    }
    const limit = q.limit ?? this.cfg.maxLimit;
    checkLimit(limit, this.cfg.maxLimit, 'distinct');
    const value = sql<string>`${column}::text`;
    const conditions: SQL[] = [isNotNull(column)];
    if (q.tenantId !== null) conditions.push(tenantScope(q.tenantId).of(auditLog));
    if (q.q !== undefined && q.q !== '') conditions.push(ilike(value, likePattern(q.q)));
    const rows = await this.db
      .selectDistinct({ value })
      .from(auditLog)
      .where(and(...conditions))
      .orderBy(value)
      .limit(limit);
    return rows.map((r) => r.value);
  }

  async exportCsv(q: AuditExportQuery, opts: AuditExportOptions = {}): Promise<string> {
    const columns = opts.columns ?? DEFAULT_COLUMNS;
    checkColumns(columns);
    const max = this.cfg.exportMax ?? 10_000;
    const sort = sortOf(q.order);
    const scoped = scopedQuery(this.db, auditLog, tenantScope(q.tenantId));
    const conditions = filterOf(q);
    const total = await scoped.count(...conditions);
    if (total > max) {
      throw new LaunchwrightError('audit.export.too-large', `The export matches ${total} rows; at most ${max}. Narrow the filters.`, { context: { total, max } });
    }
    const rows = await this.db
      .select()
      .from(auditLog)
      .where(scoped.where(...conditions))
      .orderBy(...orderBy(sort))
      .limit(max);
    const lines = [
      columns.map((c) => csvCell(c.name)).join(','),
      ...rows.map((r) => {
        const entry = toEntry(r);
        return columns.map((c) => csvCell(c.value(entry))).join(',');
      }),
    ];
    if (opts.actor !== undefined) {
      await this.record({
        actor: opts.actor,
        action: 'audit.export',
        entity: 'audit',
        entityId: 'csv',
        before: null,
        after: null,
        tenantId: q.tenantId,
        ip: opts.ip ?? null,
        meta: exportMeta(q, rows.length),
      });
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  async prune(olderThan: Date, opts: WriteOptions = {}): Promise<number> {
    if (!(olderThan instanceof Date) || Number.isNaN(olderThan.getTime())) {
      throw new LaunchwrightError('audit.prune.invalid', 'prune(olderThan) needs a valid Date.');
    }
    const removed = await (opts.tx ?? this.db).delete(auditLog).where(lt(auditLog.at, olderThan)).returning({ id: auditLog.id });
    return removed.length;
  }
}
