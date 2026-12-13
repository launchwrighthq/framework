// The table map: module and table key to the physical table name.
// A table that `table()` makes keeps its default name. Each Db renders the names under its own map
// (`tables` of `openDb`), so two apps with two maps can share one process. No map lives in a module.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * A project's table renames: `{ <module>: { <key>: '<physical name>' } }`. A Db renames each
 * identifier that is the default name of a renamed table, so a column or an alias with that name
 * gets the new name too.
 */
export type TableMap = Record<string, Record<string, string>>;

/**
 * How a Db applies its table map. `name`: each identifier that is the default name of a renamed
 * table. `identity`: only the tables that `table()` made, so another table with that name keeps it.
 */
export type RenameBy = 'name' | 'identity';

/** Identifies a framework table. `Symbol.for` lets two copies of this package see the same marker. */
export const LW_TABLE: unique symbol = Symbol.for('launchwright.db.table');

/** The identity of a table that `table()` made. */
export interface TableIdentity {
  readonly module: string;
  readonly key: string;
}

const NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * The SQL name of a TS name: `tenantId` is `tenant_id`, `ai-media` is `ai_media`. Unlike the kernel
 * `snake`, a run of capitals stays one word (`userIDs` is `user_ids`), so column names do not change.
 */
export function sqlCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replaceAll('-', '_')
    .toLowerCase();
}

/** The default physical name: `<module>_<key>`, or the key alone for the `app` module. */
export function defaultTableName(module: string, key: string): string {
  return module === 'app' ? sqlCase(key) : `${sqlCase(module)}_${sqlCase(key)}`;
}

/** The stable identifier of a table, `<module>_<key>`. Generated Python tables use it as the variable name. */
export function tableIdentifier(module: string, key: string): string {
  return `${sqlCase(module)}_${sqlCase(key)}`;
}

/** The physical name of a table under a table map. Throws `db.table.name` for a name Postgres cannot take unquoted. */
export function resolveTableName(module: string, key: string, map: TableMap = {}): string {
  const name = map[module]?.[key] ?? defaultTableName(module, key);
  if (!NAME.test(name)) {
    throw new LaunchwrightError('db.table.name', `Table name "${name}" for ${module}.${key} is invalid. Use lower case letters, digits and "_", at most 63 characters.`, {
      context: { module, key, name },
    });
  }
  return name;
}

/**
 * The default physical name of a table. A Db with a map renames it in each query, also inside
 * `sql.identifier()`. For a name in a value, such as `to_regclass($1)`, call `db.tableName()`.
 */
export function tableName(module: string, key: string): string {
  return resolveTableName(module, key);
}

/** Throws `db.table.name` for a name in the map that Postgres cannot take. Gives a copy of the map. */
export function checkTableMap(map: TableMap): TableMap {
  for (const [module, keys] of Object.entries(map)) {
    for (const key of Object.keys(keys)) resolveTableName(module, key, map);
  }
  return structuredClone(map);
}

/**
 * The renames of `map`: default name to physical name, for the tables whose name changes. A Db
 * renames each identifier once, so a new name that is the default name of another renamed table
 * would be ambiguous in hand-written SQL. That map throws `db.table.chain`.
 */
export function tableRenames(map: TableMap): ReadonlyMap<string, string> {
  const renames = new Map<string, string>();
  for (const [module, keys] of Object.entries(map)) {
    for (const key of Object.keys(keys)) {
      const from = defaultTableName(module, key);
      const to = resolveTableName(module, key, map);
      if (from !== to) renames.set(from, to);
    }
  }
  for (const [from, to] of renames) {
    if (renames.has(to)) {
      throw new LaunchwrightError('db.table.chain', `Table name "${to}" (for "${from}") is the default name of another table that the map renames. Pick another name.`, {
        context: { from, to },
      });
    }
  }
  return renames;
}

/**
 * Throws `db.table.ambiguous` when two identities have one default name. With `renameBy: 'name'`, a
 * Db renames a table by its default name in the SQL text, so no map can tell such a pair apart.
 * With `renameBy: 'identity'`, a Db renames each table by its identity, so the pair passes when
 * `map` gives the two tables two physical names. Base tables and their extensions share one
 * identity and pass.
 */
export function checkDefaultNames(tables: Iterable<TableIdentity>, map: TableMap = {}, renameBy: RenameBy = 'name'): void {
  const byName = new Map<string, TableIdentity[]>();
  for (const { module, key } of tables) {
    const name = defaultTableName(module, key);
    const others = byName.get(name) ?? [];
    if (others.some((o) => o.module === module && o.key === key)) continue;
    const physical = resolveTableName(module, key, map);
    const other = others.find((o) => renameBy === 'name' || resolveTableName(o.module, o.key, map) === physical);
    if (other === undefined) {
      byName.set(name, [...others, { module, key }]);
      continue;
    }
    const pair = [`${other.module}.${other.key}`, `${module}.${key}`].sort();
    const fix = renameBy === 'name' ? 'Rename the key of one table.' : `Both have the name ${physical}. Give one of them another name in db.tables.`;
    throw new LaunchwrightError('db.table.ambiguous', `Tables ${pair.join(' and ')} share the default name ${name}. ${fix}`, {
      context: { name, tables: pair },
    });
  }
}

/**
 * The map of code that names no Db: the empty map, so every table keeps its default name.
 * @deprecated Read `db.tables` or the app's `TABLE_MAP`.
 */
export function getTableMap(): TableMap {
  return {};
}

/**
 * Checks `map` and throws `db.table.name` for a bad name. A Db reads no process map, so the call
 * changes no name.
 * @deprecated Pass the map to `openDb({ tables })` or `createDb({ tables })`.
 */
export function setTableMap(map: TableMap): void {
  checkTableMap(map);
}

/** The default Postgres schema of the tables. */
export const DEFAULT_SCHEMA = 'public';

/** A schema name that needs no quotes: lower case letters, digits and "_", at most 63 characters. */
export const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/** Gives `schema`, or throws `db.schema.name` for a name outside `SCHEMA_NAME`. */
export function checkSchemaName(schema: string): string {
  if (!SCHEMA_NAME.test(schema)) {
    throw new LaunchwrightError('db.schema.name', `Schema name "${schema}" is invalid. Use lower case letters, digits and "_", at most 63 characters.`, {
      context: { key: 'db.schema', schema },
    });
  }
  return schema;
}
