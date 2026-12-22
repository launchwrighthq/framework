// Walks the chunks of an SQL value as drizzle renders them, and finds the tenant tables and the
// unknown sources that the client does not filter.
import { Column, is, Name, Param, Placeholder, SQL, StringChunk, Subquery, Table, View } from 'drizzle-orm';
import { isPgEnum } from 'drizzle-orm/pg-core';
import { type NamedBy, SqlPosition } from './sql-position.mts';
import type { TableNames } from './tenant-names.mts';
import { isLate } from './tenant-render.mts';

/** Marks a dialect that filters, so a query builder that holds it needs no check. */
export const FILTERS: unique symbol = Symbol.for('launchwright.db.tenantDialect');

const SHARED_VIEW = Symbol.for('launchwright.db.sharedView');
const VIEW_CONFIG = Symbol.for('drizzle:ViewBaseConfig');
const ENTITY_KIND = Symbol.for('drizzle:entityKind');

/**
 * Says that a view holds no tenant rows, and gives the view back. The Db refuses a view whose tables
 * it cannot see, such as an `existing()` view. A view whose query names a tenant table stays refused.
 */
export function sharedView<V extends View>(view: V): V {
  Object.defineProperty(view, SHARED_VIEW, { value: true, configurable: true });
  return view;
}

/** The SQL that a filtering dialect built. Its chunks are frozen, so nothing joins it after the check. */
const sealed = new WeakSet<SQL>();

/**
 * Who wrote the SQL. `caller`: a table name in plain text or an unknown identifier passes. `builder`:
 * a drizzle builder without a filter, which writes the name of a joined view as an identifier, so an
 * unknown identifier is refused. `view`: the query of a view, which Postgres runs with no filter at
 * all, so a seal counts for nothing and plain text is read too.
 */
type Writer = 'caller' | 'builder' | 'view';

interface Wrapper {
  getSQL(): SQL;
  shouldOmitSQLParens?(): boolean;
  dialect?: { [FILTERS]?: true };
  /** The base tables of a drizzle select. */
  usedTables?: Iterable<string>;
}

function wrapperOf(chunk: unknown): Wrapper | undefined {
  const wrapper = chunk as Partial<Wrapper>;
  return typeof wrapper.getSQL === 'function' ? (wrapper as Wrapper) : undefined;
}

/** True for a builder that adds the tenant each time it gives its SQL. */
function filtersItself(wrapper: Wrapper): boolean {
  return wrapper.dialect?.[FILTERS] === true;
}

/** The SQL that drizzle renders in place of `param`, or undefined for a plain value. */
function sqlOfParam(param: Param): SQL | undefined {
  if (param.value === null || is(param.value, Placeholder)) return undefined;
  const mapped: unknown = param.encoder.mapToDriverValue(param.value);
  return is(mapped, SQL) ? mapped : undefined;
}

/** The kind of a drizzle object, or undefined for a plain value, which drizzle sends as a parameter. */
function entityKindOf(chunk: object): string | undefined {
  return (Object.getPrototypeOf(chunk)?.constructor as Record<symbol, string> | undefined)?.[ENTITY_KIND];
}

class TenantScan {
  /** The tenant tables and the unknown sources, as the error names them. */
  readonly found = new Set<string>();
  private position: SqlPosition;
  private writer: Writer = 'caller';
  /** Identifiers that a builder says are tables, not views. */
  private known: ReadonlySet<string> = new Set();
  /** The name of the view in progress, and true when `sharedView` marks it. */
  private view: { label: string; shared: boolean } | undefined;

  constructor(
    private readonly names: TableNames,
    start: 'table' | 'expression',
  ) {
    this.position = this.newPosition(start);
  }

  run(chunk: unknown): void {
    this.visit(chunk);
    this.position.end();
  }

  private newPosition(start: 'table' | 'expression'): SqlPosition {
    return new SqlPosition((name, by) => this.table(name, by), start);
  }

  /** One name in table position. */
  private table(name: string, by: NamedBy): void {
    if (by === 'text' && this.writer !== 'view') return;
    const tenant = this.names.tenantOf(name);
    if (tenant !== undefined) this.found.add(tenant);
    else if (this.writer !== 'caller' && !this.names.isShared(name) && !this.known.has(name)) this.unknown(`"${name}"`);
  }

  /** A source whose tables the client cannot see. */
  private unknown(label: string): void {
    if (this.view === undefined) this.found.add(label);
    else if (!this.view.shared) this.found.add(this.view.label);
  }

  private visit(chunk: unknown): void {
    if (chunk === undefined) return;
    if (chunk === null || (typeof chunk !== 'object' && typeof chunk !== 'function')) return this.position.operand();
    if (Array.isArray(chunk)) return this.visitList(chunk);
    if (is(chunk, StringChunk)) return this.position.text(chunk.value.join(''));
    if (is(chunk, Name)) return this.position.identifier(chunk.value);
    if (is(chunk, SQL)) return this.visitSql(chunk);
    if (is(chunk, Param)) return this.visitParam(chunk);
    if (is(chunk, Subquery)) return this.visitSubquery(chunk);
    if (is(chunk, SQL.Aliased) && chunk.fieldAlias !== undefined) return this.apart(chunk.sql);
    this.visitObject(chunk);
  }

  private visitObject(chunk: object): void {
    const wrapper = wrapperOf(chunk);
    if (is(chunk, Table)) {
      const tenant = this.names.tenantTable(chunk);
      if (tenant !== undefined) this.found.add(tenant);
    } else if (is(chunk, View)) {
      this.visitView(chunk);
    } else if (is(chunk, Column) || is(chunk, Placeholder) || isPgEnum(chunk)) {
      // A column reads the table that a FROM names, and the other two name no table.
    } else if (wrapper !== undefined) {
      return this.visitWrapper(wrapper);
    } else {
      const kind = entityKindOf(chunk);
      if (kind !== undefined) this.unknown(`an SQL part of the unknown kind ${kind}`);
    }
    this.position.operand();
  }

  private visitList(chunks: readonly unknown[]): void {
    this.position.text('(');
    chunks.forEach((chunk, i) => {
      if (i > 0) this.position.text(',');
      this.visit(chunk);
    });
    this.position.text(')');
  }

  private visitSql(chunk: SQL): void {
    if (this.writer !== 'view' && sealed.has(chunk)) return this.position.operand();
    for (const item of chunk.queryChunks) this.visit(item);
  }

  private visitParam(param: Param): void {
    if (isLate(param)) return;
    const inner = sqlOfParam(param);
    if (inner === undefined) this.position.operand();
    else this.visit(inner);
  }

  private visitSubquery(chunk: Subquery): void {
    const { sql, isWith, usedTables = [] } = chunk._;
    // A reference to a CTE renders its name only, and the check still covers its query.
    this.as(this.writer === 'view' ? 'view' : 'builder', usedTables, () => (isWith ? this.apart(sql) : this.visitList([sql])));
    this.position.operand();
  }

  private visitWrapper(wrapper: Wrapper): void {
    if (this.writer !== 'view' && filtersItself(wrapper)) return this.position.operand();
    const inner = wrapper.getSQL();
    this.as(this.writer === 'view' ? 'view' : 'builder', wrapper.usedTables ?? [], () => (wrapper.shouldOmitSQLParens?.() ? this.visit(inner) : this.visitList([inner])));
  }

  private visitView(view: View): void {
    const { name, query } = (view as unknown as Record<symbol, { name: string; query: SQL | undefined }>)[VIEW_CONFIG] as { name: string; query: SQL | undefined };
    const before = this.view;
    // The marker of the outer view covers a view inside it.
    this.view = { label: `view "${name}"`, shared: before?.shared === true || SHARED_VIEW in view };
    if (query === undefined) this.unknown(name);
    else this.as('view', [], () => this.apart(query));
    this.view = before;
  }

  private as(writer: Writer, tables: Iterable<string>, fn: () => void): void {
    const { writer: before, known } = this;
    // A name that waits for its next chunk belongs to the writer that gave it.
    this.position.end();
    this.writer = writer;
    this.known = new Set([...tables].map((t) => t.slice(t.lastIndexOf('.') + 1)));
    fn();
    this.position.end();
    this.writer = before;
    this.known = known;
  }

  /** Reads SQL that does not render at this place, such as the query of a view. */
  private apart(chunk: unknown): void {
    const before = this.position;
    this.position = this.newPosition('expression');
    this.visit(chunk);
    this.position.end();
    this.position = before;
    before.operand();
  }
}

/**
 * The tenant tables and the unknown sources that `fragments` read outside a filtered query. `start`
 * is `table` for a fragment that stands after `from` or `join`.
 */
export function scanTables(names: TableNames, fragments: readonly unknown[], start: 'table' | 'expression' = 'expression'): Set<string> {
  const out = new Set<string>();
  for (const fragment of fragments) {
    const scan = new TenantScan(names, start);
    scan.run(fragment);
    for (const table of scan.found) out.add(table);
  }
  return out;
}

/** A copy of `chunk` that shares no part with the caller that can still take SQL. */
function fixed(chunk: unknown): unknown {
  if (Array.isArray(chunk)) return Object.freeze(chunk.map(fixed));
  if (is(chunk, SQL)) return sealed.has(chunk) ? chunk : fixedSql(chunk);
  if (is(chunk, Param)) return isLate(chunk) ? chunk : fixed(sqlOfParam(chunk)) ?? chunk;
  if (is(chunk, Subquery)) {
    const { sql, selectedFields, alias, isWith, usedTables } = chunk._;
    return new Subquery(fixedSql(sql as SQL), selectedFields, alias, isWith, usedTables);
  }
  if (is(chunk, SQL.Aliased) && chunk.fieldAlias !== undefined) return chunk;
  if (typeof chunk !== 'object' || chunk === null || is(chunk, StringChunk) || is(chunk, Name) || is(chunk, Table) || is(chunk, View) || is(chunk, Column) || is(chunk, Placeholder)) return chunk;
  const wrapper = wrapperOf(chunk);
  if (wrapper === undefined || filtersItself(wrapper)) return chunk;
  const inner = fixed(wrapper.getSQL());
  return wrapper.shouldOmitSQLParens?.() ? inner : new SQL([new StringChunk('('), inner as SQL, new StringChunk(')')]);
}

function fixedSql(chunk: SQL): SQL {
  const copy = new SQL(chunk.queryChunks.map((c) => fixed(c) as SQL));
  (copy as unknown as { shouldInlineParams: boolean }).shouldInlineParams = (chunk as unknown as { shouldInlineParams: boolean }).shouldInlineParams;
  Object.freeze(copy.queryChunks);
  return copy;
}

/**
 * `out` behind a wrapper that later scans skip. The part inside is a frozen copy, so SQL that the
 * caller appends to the result, or to a fragment of the query, is outside it and gets its own check.
 */
export function sealSql(out: SQL): SQL {
  const done = fixedSql(out);
  sealed.add(done);
  return new SQL([done]);
}
