// The SQL of `lw tenant adopt`: one text per migration file, from the plan.
import { DEFAULT_TENANT_ID, type SnapshotIndex, STATEMENT_BREAKPOINT } from '@launchwrighthq/db';
import { indexName, storedName, type TableKey, TENANT_COLUMN } from './adopt-keys.mts';
import type { AdoptPlan } from './adopt-plan.mts';

/** The first line of a migration whose statements run one by one, outside a transaction. */
export const NO_TRANSACTION = '-- lw:no-transaction';

/** One migration file: the name after its number, and its text. */
export interface MigrationText {
  name: string;
  text: string;
}

const q = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const tenant = q(TENANT_COLUMN);

function migration(name: string, header: string[], statements: string[]): MigrationText[] {
  if (statements.length === 0) return [];
  return [{ name, text: `${header.join('\n')}\n${statements.join(`\n${STATEMENT_BREAKPOINT}\n`)}\n` }];
}

/**
 * The statements that build one index without a write lock. A build that fails leaves an invalid
 * index with the name, so the drop makes a second run start clean.
 */
function buildIndex(name: string, table: string, i: Omit<SnapshotIndex, 'name'>, nulls = ''): string[] {
  const columns = i.columns.map((c) => {
    const desc = i.desc?.includes(c) ? ' DESC' : '';
    if (i.nullsFirst?.includes(c)) return `${q(c)}${desc} NULLS FIRST`;
    return `${q(c)}${desc}${desc === '' ? '' : ' NULLS LAST'}`;
  });
  const where = i.where === undefined ? '' : ` WHERE ${i.where}`;
  return [
    `DROP INDEX CONCURRENTLY IF EXISTS ${q(name)};`,
    `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX CONCURRENTLY ${q(name)} ON ${q(table)} USING btree (${columns.join(', ')})${nulls}${where};`,
  ];
}

function dropKey(table: string, key: TableKey): string {
  return key.kind === 'index' ? `DROP INDEX ${q(key.name)};` : `ALTER TABLE ${q(table)} DROP CONSTRAINT ${q(key.name)};`;
}

/** Gives the index `built` the role and the name of `key`. */
function attachKey(table: string, key: TableKey, built: string): string[] {
  if (key.kind === 'index') return built === key.name ? [] : [`ALTER INDEX ${q(built)} RENAME TO ${q(key.name)};`];
  return [`ALTER TABLE ${q(table)} ADD CONSTRAINT ${q(key.name)} ${key.kind === 'primary' ? 'PRIMARY KEY' : 'UNIQUE'} USING INDEX ${q(built)};`];
}

/** The migration files of the conversion, in order. A file with no statement is left out. */
export function adoptMigrations(plan: AdoptPlan): MigrationText[] {
  const columns: string[] = [];
  const indexes: string[] = [];
  const keys = plan.foreignKeys.map((fk) => `ALTER TABLE ${q(fk.table)} DROP CONSTRAINT ${q(fk.name)};`);
  const oldNames = new Set(plan.tables.flatMap((t) => t.keys.map((k) => storedName(k.from.name))));
  let temporary = 0;
  for (const t of plan.tables) {
    if (t.column) columns.push(`ALTER TABLE ${q(t.table)} ADD COLUMN ${tenant} ${t.column.type} DEFAULT '${DEFAULT_TENANT_ID}' NOT NULL;`);
    for (const { from, to } of t.keys) {
      // A key that keeps its name needs another one until the old key is gone.
      const built = oldNames.has(storedName(to.name)) ? `lw_tenant_key_${(temporary += 1)}` : to.name;
      indexes.push(...buildIndex(built, t.table, to.index ?? { columns: to.columns, unique: true }, to.nullsNotDistinct ? ' NULLS NOT DISTINCT' : ''));
      keys.push(dropKey(t.table, from), ...attachKey(t.table, to, built));
    }
    for (const i of t.indexes) indexes.push(...buildIndex(indexName(t.table, i), t.table, i));
  }
  return [
    ...migration(
      'tenant_adopt_columns',
      ['-- Every row gets the default tenant. Postgres stores a constant default and rewrites no table.', '-- In the next release, lw tenant adopt --drop-default writes the migration that drops the default.'],
      columns,
    ),
    ...migration('tenant_adopt_indexes', [NO_TRANSACTION, '-- Builds each key with the tenant beside the old key, while the application writes.'], indexes),
    ...migration('tenant_adopt_keys', ['-- Drops each old key and puts the key with the tenant in its place.'], keys),
  ];
}

const NAME = '"((?:[^"]|"")+)"';
const ADDED = new RegExp(`^ALTER TABLE ${NAME} ADD COLUMN ${tenant} uuid DEFAULT '${DEFAULT_TENANT_ID}' NOT NULL;`);
const DEFAULT_DROPPED = new RegExp(`^ALTER TABLE ${NAME} ALTER COLUMN ${tenant} DROP DEFAULT;`);
const TABLE_DROPPED = new RegExp(`^DROP TABLE ${NAME}`);
const TABLE_RENAMED = new RegExp(`^ALTER TABLE ${NAME} RENAME TO ${NAME};`);

function nameIn(match: RegExpExecArray | null, group = 1): string | undefined {
  return match?.[group]?.replaceAll('""', '"');
}

/** The tables whose tenant column still has the default, by the migration texts in order. */
export function tablesWithDefault(texts: string[]): string[] {
  const out = new Set<string>();
  for (const line of texts.flatMap((t) => t.split('\n'))) {
    const added = nameIn(ADDED.exec(line));
    if (added !== undefined) out.add(added);
    const gone = nameIn(DEFAULT_DROPPED.exec(line)) ?? nameIn(TABLE_DROPPED.exec(line));
    if (gone !== undefined) out.delete(gone);
    const renamed = TABLE_RENAMED.exec(line);
    const [from, to] = [nameIn(renamed), nameIn(renamed, 2)];
    if (from !== undefined && to !== undefined && out.delete(from)) out.add(to);
  }
  return [...out].sort();
}

/** The migration that drops the default of the tenant column of `tables`. */
export function dropDefaultMigration(tables: string[]): MigrationText[] {
  return migration(
    'tenant_adopt_default',
    ['-- Apply this when no replica of the release before tenant_id is left: its inserts name no tenant.'],
    tables.map((t) => `ALTER TABLE ${q(t)} ALTER COLUMN ${tenant} DROP DEFAULT;`),
  );
}
