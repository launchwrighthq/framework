// The `table()` files that `lw db import --from-sqlalchemy` writes: one file per group of tables.
// An object that the snapshot cannot carry goes to `unsupported`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { camel } from '@launchwrighthq/kernel/text';
import type { ImportedColumn, ImportedSchema, ImportedTable, UnsupportedObject } from './importer.mts';
import { DEFAULT_SCHEMA, sqlCase } from './names.mts';
import { canonicalType, sqlTsType } from './sql-types.mts';

export interface GroupFile {
  group: string;
  /** `<group>.mts`. */
  file: string;
  tables: string[];
  text: string;
}

export interface ImportPlan {
  files: GroupFile[];
  unsupported: UnsupportedObject[];
}

export interface PlanOptions {
  /** `<module>:<metadata>`, named in the header of each file. */
  target: string;
  /** The group of each table. A table that it does not name is a group of its own. */
  groups?: Map<string, string>;
  /** The Postgres schema of the project (`db.schema`). A table in another schema is unsupported. */
  schema?: string;
}

const TABLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED = new Set(
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await'.split(' '),
);
/** A TS string literal in single quotes. */
const lit = (s: string): string => `'${s.replace(/[\\']/g, '\\$&').replace(/\n/g, '\\n')}'`;

interface Placed {
  table: ImportedTable;
  variable: string;
  group: string;
  /** Column SQL name to TS key. */
  keys: Map<string, string>;
}

function columnKeys(table: ImportedTable): Map<string, string> {
  const keys = new Map<string, string>();
  const taken = new Set<string>();
  for (const c of table.columns) {
    let key = camel(c.name);
    if (taken.has(key)) key = c.name;
    taken.add(key);
    keys.set(c.name, key);
  }
  return keys;
}

const access = (key: string): string => (IDENT.test(key) ? `.${key}` : `[${lit(key)}]`);
const prop = (key: string): string => (IDENT.test(key) ? key : lit(key));

type Enums = Map<string, string[]>;

/** The `col` builder call of a column: `col.enum` for an enum type of `enums`, else `col.sql`. */
function builderCall(type: string, sqlName: string, key: string, enums: Enums): string {
  const name = sqlCase(key) === sqlName ? '' : `, ${lit(sqlName)}`;
  const base = type.replace(/(\[\])+$/, '');
  const values = enums.get(base);
  if (values === undefined) return `col.sql<${sqlTsType(type)}>(${lit(type)}${name})`;
  const union = values.length > 0 ? values.map(lit).join(' | ') : 'string';
  const ts = type === base ? union : `(${union})${type.slice(base.length)}`;
  return `col.enum<${ts}>(${lit(type)}, [${values.map(lit).join(', ')}]${name})`;
}

function columnSource(c: ImportedColumn, key: string, onePk: boolean, enums: Enums): string {
  let b = builderCall(canonicalType(c.type), c.name, key, enums);
  if (c.nullable && !(onePk && c.primary_key)) b += '.nullable()';
  if (onePk && c.primary_key) b += '.primaryKey()';
  if (c.default !== null) b += `.default(sql.raw(${lit(c.default)}))`;
  return `  ${prop(key)}: ${b},`;
}

/** The extra config items of a table, and the unsupported objects that it leaves out. */
function extraItems(p: Placed, placed: Map<string, Placed>, unsupported: UnsupportedObject[]): { items: string[]; refs: Set<string> } {
  const t = p.table;
  const items: string[] = [];
  const refs = new Set<string>();
  const ref = (cols: string[]): string | null => (cols.every((c) => p.keys.has(c)) ? cols.map((c) => `t${access(p.keys.get(c) as string)}`).join(', ') : null);
  for (const i of t.indexes) {
    const cols = ref(i.columns);
    if (cols === null || (i.using !== null && i.using.toLowerCase() !== 'btree')) {
      unsupported.push({ kind: 'index', name: i.name, table: t.name });
      continue;
    }
    const name = i.name ? lit(i.name) : '';
    if (i.constraint) {
      items.push(`unique(${name}).on(${cols})`);
      continue;
    }
    const where = i.where !== null ? `.where(sql.raw(${lit(i.where)}))` : '';
    items.push(`${i.unique ? 'uniqueIndex' : 'index'}(${name}).on(${cols})${where}`);
  }
  for (const fk of t.foreign_keys) {
    const target = placed.get(fk.ref_table);
    const cols = ref(fk.columns);
    if (!target || cols === null || !fk.ref_columns.every((c) => target.keys.has(c))) {
      unsupported.push({ kind: 'foreign_key', name: fk.name, table: t.name });
      continue;
    }
    const owner = target === p ? 't' : target.variable;
    if (target !== p) refs.add(target.table.name);
    const foreign = fk.ref_columns.map((c) => `${owner}${access(target.keys.get(c) as string)}`).join(', ');
    const onDelete = fk.on_delete !== null ? `.onDelete(${lit(fk.on_delete.toLowerCase())})` : '';
    const action = fk.on_update !== null ? `${onDelete}.onUpdate(${lit(fk.on_update.toLowerCase())})` : onDelete;
    items.push(`foreignKey({ ${fk.name !== null ? `name: ${lit(fk.name)}, ` : ''}columns: [${cols}], foreignColumns: [${foreign}] })${action}`);
  }
  for (const c of t.checks) items.push(`check(${lit(c.name)}, sql.raw(${lit(c.sql)}))`);
  const pk = t.columns.filter((c) => c.primary_key).map((c) => c.name);
  if (pk.length > 1) items.push(`primaryKey({ name: ${lit(`${t.name}_pkey`)}, columns: [${ref(pk)}] })`);
  return { items, refs };
}

function tableSource(p: Placed, placed: Map<string, Placed>, unsupported: UnsupportedObject[], enums: Enums): { text: string; refs: Set<string> } {
  const onePk = p.table.columns.filter((c) => c.primary_key).length === 1;
  const columns = p.table.columns.map((c) => columnSource(c, p.keys.get(c.name) as string, onePk, enums));
  const { items, refs } = extraItems(p, placed, unsupported);
  const head = `export const ${p.variable} = table('app', ${lit(p.table.name)}, {\n${columns.join('\n')}\n}`;
  // The return type breaks the type cycle of two tables that reference each other.
  const text = items.length > 0 ? `${head}, (t): ExtraItem[] => [\n  ${items.join(',\n  ')},\n]);` : `${head});`;
  return { text, refs };
}

/** The names of `@launchwrighthq/db` that `body` uses. */
function dbImports(body: string): string[] {
  const used = ['check', 'col', 'foreignKey', 'index', 'primaryKey', 'sql', 'table', 'unique', 'uniqueIndex'].filter((n) => new RegExp(`(^|[^.\\w])${n}[(.]`, 'm').test(body));
  return body.includes('ExtraItem[]') ? ['type ExtraItem', ...used] : used;
}

function variableName(name: string, taken: Set<string>): string {
  let v = camel(name);
  if (RESERVED.has(v) || !IDENT.test(v) || taken.has(v)) v = `${v}Table`;
  taken.add(v);
  return v;
}

/** Places each table that the snapshot can carry in its group. The others go to `unsupported`. */
function place(schema: ImportedSchema, opts: PlanOptions, unsupported: UnsupportedObject[]): Map<string, Placed> {
  const own = opts.schema ?? DEFAULT_SCHEMA;
  const placed = new Map<string, Placed>();
  const taken = new Set<string>();
  for (const t of [...schema.tables].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!TABLE_NAME.test(t.name) || (t.schema !== null && t.schema !== own)) {
      unsupported.push({ kind: 'table', name: t.name, table: t.name });
      continue;
    }
    placed.set(t.name, { table: t, variable: variableName(t.name, taken), group: opts.groups?.get(t.name) ?? t.name, keys: columnKeys(t) });
  }
  for (const name of opts.groups?.keys() ?? []) {
    if (!schema.tables.some((t) => t.name === name)) {
      throw new LaunchwrightError('db.import.groups', `The group map names table ${name}, which the metadata does not have.`, { context: { table: name } });
    }
  }
  return placed;
}

/** One `table()` file per group, and every object that the files leave out. */
export function planImport(schema: ImportedSchema, opts: PlanOptions): ImportPlan {
  const unsupported = [...schema.unsupported];
  const placed = place(schema, opts, unsupported);
  const enums: Enums = new Map(schema.enums.map((e) => [e.name, e.values]));
  const byGroup = new Map<string, Placed[]>();
  for (const p of placed.values()) byGroup.set(p.group, [...(byGroup.get(p.group) ?? []), p]);
  const files: GroupFile[] = [];
  for (const [group, members] of [...byGroup].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const parts = members.map((p) => tableSource(p, placed, unsupported, enums));
    const body = parts.map((x) => x.text).join('\n\n');
    const others = new Map<string, string[]>();
    for (const r of new Set(parts.flatMap((x) => [...x.refs]))) {
      const target = placed.get(r) as Placed;
      if (target.group !== group) others.set(target.group, [...(others.get(target.group) ?? []), target.variable]);
    }
    const lines = [
      `// Imported from ${opts.target} by lw db import --from-sqlalchemy. Change it as any table file.`,
      `import { ${dbImports(body).join(', ')} } from '@launchwrighthq/db';`,
      ...[...others].sort(([a], [b]) => (a < b ? -1 : 1)).map(([g, vars]) => `import { ${vars.sort().join(', ')} } from './${g}.mts';`),
      '',
      body,
      '',
    ];
    files.push({ group, file: `${group}.mts`, tables: members.map((p) => p.table.name), text: lines.join('\n') });
  }
  return { files, unsupported };
}
