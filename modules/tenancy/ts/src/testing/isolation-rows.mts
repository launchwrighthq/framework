// The rows that the isolation check writes: one per tenant in each tenant table, with their parents.
import { randomInt, randomUUID } from 'node:crypto';
import { type AnyLwTable, asTenant, type Db, isLwTable, metaOf, pgError, SQLSTATE } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { getTableColumns, getTableName, is, SQL } from 'drizzle-orm';
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { type TenantRow, tenants } from '../schema.mts';

export type Row = Record<string, unknown>;

/** Column values per table `<module>.<key>`, for a column whose value the check cannot choose. */
export type IsolationValues = Record<string, (tenant: TenantRow) => Row>;

/** One row of one tenant in a tenant table. */
export interface SeededRow {
  table: AnyLwTable;
  tenant: TenantRow;
  row: Row;
}

/** The value of a unique text column, equal in both tenants. */
export const SHARED_TEXT = 'isolation-shared';
const SHARED_UUID = '7e4a0000-0000-4000-8000-000000000001';
const FIXED_TIME = Date.parse('2026-01-01T00:00:00Z');
const TENANT_COLUMN = 'tenant_id';
const TEXT_TYPES = new Set(['text', 'varchar', 'character varying', 'char', 'character', 'citext']);
const NUMBER_TYPES = new Set(['smallint', 'integer', 'bigint', 'numeric', 'real', 'double precision']);

/** The part of a column in the keys of its table. `shared`: in a key that starts with the tenant. `own`: in a key over all tenants. */
type KeyRole = 'shared' | 'own' | 'none';

/** `<module>.<key>`, else the SQL name. */
export function labelOf(t: PgTable): string {
  if (!isLwTable(t)) return getTableName(t);
  const meta = metaOf(t);
  return `${meta.module}.${meta.key}`;
}

function columnsOf(t: PgTable): Array<[string, PgColumn]> {
  return Object.entries(getTableColumns(t)) as Array<[string, PgColumn]>;
}

/** The column names of each unique key and composite primary key of `t`. An expression has no name. */
function keysOf(t: PgTable): string[][] {
  const { indexes, uniqueConstraints, primaryKeys } = getTableConfig(t);
  const names = (columns: readonly unknown[]) => columns.map((c) => (c as { name?: string }).name).filter((n): n is string => n !== undefined);
  return [
    ...indexes.filter((i) => i.config.unique).map((i) => names(i.config.columns)),
    ...uniqueConstraints.map((u) => names(u.columns)),
    ...primaryKeys.map((p) => names(p.columns)),
  ];
}

function rolesOf(t: PgTable): Map<string, KeyRole> {
  const roles = new Map<string, KeyRole>();
  for (const [, c] of columnsOf(t)) if (c.primary || c.isUnique) roles.set(c.name, 'own');
  for (const key of keysOf(t)) {
    const own = !key.includes(TENANT_COLUMN);
    for (const name of key) if (own || !roles.has(name)) roles.set(name, own ? 'own' : 'shared');
  }
  return roles;
}

/** True for a column that Postgres computes, so no statement may write it. */
function isComputed(c: PgColumn): boolean {
  return c.generated !== undefined || c.generatedIdentity !== undefined;
}

/** True when the check gives `c` a value, and false when NULL or the default is right. */
function needsValue(c: PgColumn, role: KeyRole): boolean {
  if (isComputed(c)) return false;
  if (role === 'none') return c.notNull && !c.hasDefault;
  const newPerRow = c.defaultFn !== undefined || is(c.default, SQL) || c.getSQLType().endsWith('serial');
  return role === 'own' ? !newPerRow : newPerRow || c.default === undefined;
}

function numberFor(c: PgColumn, base: string, role: KeyRole): unknown {
  const n = role === 'own' ? randomInt(2, base === 'smallint' ? 32_767 : 2 ** 31 - 1) : 1;
  if (c.dataType === 'bigint') return BigInt(n);
  return c.dataType === 'string' ? String(n) : n;
}

function textFor(type: string, role: KeyRole, marker: string): string {
  const length = Number(/\((\d+)\)/.exec(type)?.[1] ?? Number.POSITIVE_INFINITY);
  // A marker is random up to its end, so a short column keeps the end.
  return role === 'shared' ? SHARED_TEXT.slice(0, length) : marker.slice(-length);
}

/** A value of the SQL type of `c`. Throws `tenancy.isolation.value` for a type that it does not know. */
function valueFor(c: PgColumn, role: KeyRole, marker: string, table: string): unknown {
  const type = c.getSQLType().toLowerCase();
  if (type.endsWith(']')) return [];
  if (c.enumValues?.[0] !== undefined) return c.enumValues[0];
  const base = type.replace(/\(.*\)/, '').trim();
  if (TEXT_TYPES.has(base)) return textFor(type, role, marker);
  if (NUMBER_TYPES.has(base)) return numberFor(c, base, role);
  const at = new Date(FIXED_TIME + (role === 'own' ? randomInt(1, 2 ** 31) * 1000 : 0));
  if (base.startsWith('timestamp')) return c.dataType === 'string' ? at.toISOString() : at;
  switch (base) {
    case 'uuid':
      return role === 'shared' ? SHARED_UUID : randomUUID();
    case 'boolean':
      return false;
    case 'date':
      return c.dataType === 'date' ? at : at.toISOString().slice(0, 10);
    case 'time':
      return '00:00:00';
    case 'interval':
      return '1 day';
    case 'json':
    case 'jsonb':
      return {};
    case 'bytea':
      return new TextEncoder().encode(role === 'shared' ? SHARED_TEXT : marker);
    default:
      throw new LaunchwrightError('tenancy.isolation.value', `tenantIsolation has no value for column ${c.name} (${type}) of ${table}. Give one in the option values, under '${table}'.`, {
        context: { table, column: c.name, type },
      });
  }
}

/** The key in a row of `t` that holds the SQL column `name`. */
function rowKey(t: PgTable, name: string): string {
  const found = columnsOf(t).find(([, c]) => c.name === name);
  if (found === undefined) throw new LaunchwrightError('tenancy.isolation.column', `Table ${labelOf(t)} has no column ${name}.`, { context: { table: labelOf(t), column: name } });
  return found[0];
}

function insertError(cause: unknown, table: string, tenant: TenantRow): LaunchwrightError {
  const pg = pgError(cause);
  if (pg?.code !== SQLSTATE.uniqueViolation) {
    return new LaunchwrightError('tenancy.isolation.insert', `tenantIsolation cannot insert a row into ${table}. Give the values that the table needs in the option values, under '${table}'.`, {
      cause,
      context: { table },
    });
  }
  return new LaunchwrightError(
    'tenancy.isolation.key',
    `Tenant ${tenant.slug} cannot insert its row into ${table}: another tenant holds the same value of the unique key ${pg.constraint ?? '(no name)'} in the database. Start the key with tenant_id, or mark it with acrossTenants() when the value is unique over all tenants.`,
    { cause, context: { table, constraint: pg.constraint } },
  );
}

/** The rows of both tenants, and the text in them that names one row. */
export class IsolationRows {
  /** The rows in the tenant tables, a parent before its child. */
  readonly seeded: SeededRow[] = [];
  /** Each text that only one row holds, with the tenant and the table of the row. */
  readonly markers = new Map<string, { tenantId: string; table: string }>();
  private readonly rows = new Map<string, Row>();
  private readonly open = new Set<string>();
  /** The last table object of each identity: an extension comes after its base and holds every column of it. */
  private readonly tables = new Map<string, AnyLwTable>();

  constructor(
    private readonly db: Db,
    tables: readonly AnyLwTable[],
    private readonly values: IsolationValues,
  ) {
    for (const t of tables) this.tables.set(labelOf(t), t);
  }

  /** The tenant tables, each physical table once. */
  tenantTables(): AnyLwTable[] {
    return [...this.tables.values()].filter((t) => metaOf(t).tenant === true);
  }

  /** The row of `tenant` in `table`. The first call inserts it, after its parents. */
  async rowOf(table: PgTable, tenant: TenantRow): Promise<Row> {
    const label = labelOf(table);
    if (label === labelOf(tenants)) return tenant;
    const t = this.tables.get(label) ?? table;
    const id = columnsOf(t).some(([, c]) => c.name === TENANT_COLUMN) ? `${label} ${tenant.id}` : label;
    const known = this.rows.get(id);
    if (known !== undefined) return known;
    if (this.open.has(id)) {
      throw new LaunchwrightError('tenancy.isolation.cycle', `The foreign keys of ${label} form a cycle with no nullable column, so tenantIsolation cannot insert the first row.`, { context: { table: label } });
    }
    this.open.add(id);
    const row = await this.insert(t, tenant, label);
    this.open.delete(id);
    this.rows.set(id, row);
    if (isLwTable(t) && metaOf(t).tenant === true) this.seeded.push({ table: t, tenant, row });
    return row;
  }

  private async insert(t: PgTable, tenant: TenantRow, label: string): Promise<Row> {
    const values = { ...this.ownValues(t, tenant, label), ...(await this.parentValues(t, tenant)), ...this.values[label]?.(tenant) };
    let rows: Row[];
    try {
      rows = (await asTenant(tenant.id, () => this.db.insert(t).values(values).returning())) as Row[];
    } catch (cause) {
      throw insertError(cause, label, tenant);
    }
    const [row] = rows;
    if (row === undefined) throw new LaunchwrightError('tenancy.isolation.insert', `The insert into ${label} returned no row.`, { context: { table: label } });
    return row;
  }

  private ownValues(t: PgTable, tenant: TenantRow, label: string): Row {
    const roles = rolesOf(t);
    const marker = `row-${randomUUID()}`;
    const out: Row = {};
    for (const [key, c] of columnsOf(t)) {
      if (c.name === TENANT_COLUMN) {
        if (!isLwTable(t) || metaOf(t).tenant !== true) out[key] = tenant.id;
        continue;
      }
      const role = roles.get(c.name) ?? 'none';
      if (!needsValue(c, role)) continue;
      out[key] = valueFor(c, role, marker, label);
      if (out[key] === marker) this.markers.set(marker, { tenantId: tenant.id, table: label });
    }
    return out;
  }

  /** The foreign key columns. A nullable key stays NULL when its parent is no tenant table, or is still open. */
  private async parentValues(t: PgTable, tenant: TenantRow): Promise<Row> {
    const out: Row = {};
    for (const fk of getTableConfig(t).foreignKeys) {
      const { columns, foreignColumns, foreignTable } = fk.reference();
      const parent = this.tables.get(labelOf(foreignTable)) ?? foreignTable;
      const inTenant = isLwTable(parent) && metaOf(parent).tenant === true && !this.open.has(`${labelOf(parent)} ${tenant.id}`);
      const nullable = columns.filter((c) => !c.notNull);
      if (nullable.length > 0 && !inTenant) {
        for (const c of nullable) out[rowKey(t, c.name)] = null;
        continue;
      }
      const row = await this.rowOf(parent, tenant);
      for (const [i, c] of columns.entries()) {
        if (c.name !== TENANT_COLUMN) out[rowKey(t, c.name)] = row[rowKey(parent, (foreignColumns[i] as PgColumn).name)];
      }
    }
    return out;
  }
}

/** The values of `row` that an update may write: no key, no foreign key, no tenant and no computed column. */
export function plainValues(t: AnyLwTable, row: Row): Row {
  const roles = rolesOf(t);
  const refs = new Set(getTableConfig(t).foreignKeys.flatMap((fk) => fk.reference().columns.map((c) => c.name)));
  const plain = columnsOf(t).filter(([, c]) => c.name !== TENANT_COLUMN && !roles.has(c.name) && !refs.has(c.name) && !isComputed(c));
  return Object.fromEntries(plain.map(([key]) => [key, row[key]]));
}

/** The one-column UUID primary key of `row`, or none. */
export function idsOf(t: AnyLwTable, row: Row): string[] {
  return columnsOf(t)
    .filter(([, c]) => c.primary && c.getSQLType() === 'uuid')
    .map(([key]) => String(row[key]));
}
