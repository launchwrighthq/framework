// `lw db diff`: the SQL between two snapshots, by drizzle-kit, with table renames from the table map.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readJsonOrNull } from '@launchwrighthq/kernel/fs';
import type { AdoptConfig } from '../config.mts';
import { kitAdopt, lastKitSnapshot } from './adopt.mts';
import { type Snapshot, SNAPSHOT_VERSION, tablesFromSnapshot, writeText } from './snapshot.mts';
import { comparableDefault, comparableSql } from './sql-text.mts';

/** The snapshot of an empty schema: the start of the first diff. */
export const EMPTY_SNAPSHOT: Snapshot = { version: SNAPSHOT_VERSION, dialect: 'postgresql', tables: [] };

/** The migration file separator that drizzle-kit writes and `migrate()` splits on. */
export const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

interface KitTable {
  name: string;
  columns: Record<string, { type: string; default?: unknown }>;
  indexes: Record<string, { name: string; columns: Array<{ expression: string; asc?: boolean }>; isUnique: boolean; where?: string }>;
  foreignKeys: Record<string, { name: string; tableTo: string; columnsFrom: string[]; columnsTo: string[] }>;
  compositePrimaryKeys: Record<string, { name: string; columns: string[] }>;
  uniqueConstraints: Record<string, { name: string; columns: string[] }>;
  checkConstraints?: Record<string, { name: string; value: string }>;
}

interface KitSchema {
  tables: Record<string, KitTable>;
  [key: string]: unknown;
}

type Kit = typeof import('drizzle-kit/api');

async function kit(): Promise<Kit> {
  return import('drizzle-kit/api');
}

function kitJson(api: Kit, snapshot: Snapshot): KitSchema {
  return api.generateDrizzleJson(tablesFromSnapshot(snapshot)) as unknown as KitSchema;
}

const identity = (t: { module: string; key: string }): string => `${t.module}\u0000${t.key}`;
const q = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** RENAME statements for the constraints and indexes whose generated names change with a table rename. */
function constraintRenames(before: KitSchema, after: KitSchema, pairs: Array<[string, string]>, renames: Map<string, string>): string[] {
  const out: string[] = [];
  const to = (name: string): string => renames.get(name) ?? name;
  for (const [oldName, newName] of pairs) {
    const a = before.tables[`public.${oldName}`];
    const b = after.tables[`public.${newName}`];
    if (!a || !b) continue;
    const match = <T extends { name: string }>(left: Record<string, T>, right: Record<string, T>, sig: (x: T, mapped: boolean) => string, emit: (from: string, to: string) => string): void => {
      const bySig = new Map(Object.values(right).map((x) => [sig(x, false), x.name]));
      for (const x of Object.values(left)) {
        const target = bySig.get(sig(x, true));
        if (target && target !== x.name) out.push(emit(x.name, target));
      }
    };
    const constraint = (from: string, target: string): string => `ALTER TABLE ${q(newName)} RENAME CONSTRAINT ${q(from)} TO ${q(target)};`;
    match(a.foreignKeys, b.foreignKeys, (f, mapped) => `${f.columnsFrom.join(',')}>${mapped ? to(f.tableTo) : f.tableTo}.${f.columnsTo.join(',')}`, constraint);
    match(a.uniqueConstraints, b.uniqueConstraints, (u) => u.columns.join(','), constraint);
    match(a.compositePrimaryKeys, b.compositePrimaryKeys, (p) => p.columns.join(','), constraint);
    match(
      a.indexes,
      b.indexes,
      (i) => `${i.isUnique}:${i.columns.map((c) => `${c.expression}${c.asc === false ? ' desc' : ''}`).join(',')}:${i.where ?? ''}`,
      (from, target) => `ALTER INDEX ${q(from)} RENAME TO ${q(target)};`,
    );
  }
  return out;
}

/**
 * The schema `a` without the tables and columns that `c` does not have, and without the indexes and
 * constraints on them. drizzle-kit asks a question when one diff both drops and adds tables or
 * columns. Two diffs, a to mid (drops only) and mid to c (adds only), never ask.
 */
function withoutRemoved(a: KitSchema, c: KitSchema): KitSchema {
  const mid = structuredClone(a);
  for (const [key, t] of Object.entries(mid.tables)) {
    const target = c.tables[key];
    if (!target) {
      delete mid.tables[key];
      continue;
    }
    const gone = new Set(Object.keys(t.columns).filter((col) => !(col in target.columns)));
    for (const col of gone) delete t.columns[col];
    const uses = (cols: string[]): boolean => cols.some((col) => gone.has(col));
    for (const [k, i] of Object.entries(t.indexes)) if (uses(i.columns.map((x) => x.expression))) delete t.indexes[k];
    for (const [k, f] of Object.entries(t.foreignKeys)) if (uses(f.columnsFrom)) delete t.foreignKeys[k];
    for (const [k, u] of Object.entries(t.uniqueConstraints)) if (uses(u.columns)) delete t.uniqueConstraints[k];
    for (const [k, p] of Object.entries(t.compositePrimaryKeys)) if (uses(p.columns)) delete t.compositePrimaryKeys[k];
  }
  for (const t of Object.values(mid.tables)) {
    for (const [k, f] of Object.entries(t.foreignKeys)) {
      const target = mid.tables[`public.${f.tableTo}`];
      if (!target || f.columnsTo.some((col) => !(col in target.columns))) delete t.foreignKeys[k];
    }
  }
  return mid;
}

/**
 * The SQL statements that change schema `prev` into schema `cur`.
 * A table whose module and key stay the same but whose name changes is renamed, never dropped
 * by the table map. The constraints and indexes whose generated names hold the table name are renamed too.
 */
export async function diffSnapshots(prev: Snapshot, cur: Snapshot): Promise<string[]> {
  const api = await kit();
  const current = new Map(cur.tables.map((t) => [identity(t), t]));
  const renames = new Map<string, string>();
  for (const t of prev.tables) {
    const next = current.get(identity(t));
    if (next && next.name !== t.name) renames.set(t.name, next.name);
  }
  const renamed: Snapshot = {
    ...prev,
    tables: prev.tables.map((t) => ({
      ...t,
      name: renames.get(t.name) ?? t.name,
      foreignKeys: t.foreignKeys.map((fk) => ({ ...fk, table: renames.get(fk.table) ?? fk.table })),
    })),
  };
  const statements: string[] = [];
  const start = kitJson(api, renamed);
  if (renames.size > 0) {
    for (const [from, to] of renames) statements.push(`ALTER TABLE ${q(from)} RENAME TO ${q(to)};`);
    const pairs = prev.tables.map((t): [string, string] => [t.name, renames.get(t.name) ?? t.name]);
    statements.push(...constraintRenames(kitJson(api, prev), start, pairs, renames));
  }
  statements.push(...(await kitDiff(api, start, kitJson(api, cur))));
  return statements.map(withoutSchema);
}

/** True when the SQL text `expression` names `column`, quoted or bare. */
function mentions(expression: string, column: string): boolean {
  const name = column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_])${name}($|[^A-Za-z0-9_])`).test(expression);
}

/**
 * The schema `a` without each check constraint that names a column that `c` does not have.
 * Postgres drops such a check with its column, so the check goes in a diff before the column drop.
 */
function withoutStaleChecks(a: KitSchema, c: KitSchema): KitSchema {
  const pre = structuredClone(a);
  for (const [key, t] of Object.entries(pre.tables)) {
    const target = c.tables[key];
    if (!target) continue;
    const gone = Object.keys(t.columns).filter((col) => !(col in target.columns));
    for (const [k, check] of Object.entries(t.checkConstraints ?? {})) {
      if (gone.some((col) => mentions(check.value, col))) delete t.checkConstraints?.[k];
    }
  }
  return pre;
}

/**
 * The drizzle-kit statements from `start` to `end`: the checks on dropped columns, then the other
 * drops, then the adds, so drizzle-kit never asks and Postgres never drops a check twice.
 */
async function kitDiff(api: Kit, start: KitSchema, end: KitSchema): Promise<string[]> {
  const pre = withoutStaleChecks(start, end);
  const mid = withoutRemoved(pre, end);
  type KitPrev = Parameters<Kit['generateMigration']>[0];
  const steps: Array<[KitSchema, KitSchema]> = [
    [start, pre],
    [pre, mid],
    [mid, end],
  ];
  const out: string[] = [];
  for (const [from, to] of steps) out.push(...(await api.generateMigration(from as unknown as KitPrev, to as unknown as KitPrev)));
  return out;
}

/**
 * `schema` with each check condition and each partial index condition in the form of
 * `comparableSql`, and each column default in the form of `comparableDefault`.
 */
function comparable(schema: KitSchema): KitSchema {
  const out = structuredClone(schema);
  for (const t of Object.values(out.tables)) {
    for (const c of Object.values(t.columns)) {
      if (c.default !== undefined) c.default = comparableDefault(c.default, c.type);
    }
    for (const check of Object.values(t.checkConstraints ?? {})) check.value = comparableSql(check.value, t.name);
    for (const i of Object.values(t.indexes)) {
      if (i.where !== undefined) i.where = comparableSql(i.where, t.name);
    }
  }
  return out;
}

/**
 * The SQL statements that change the drizzle-kit snapshot `prev` (see `lastKitSnapshot`) into schema
 * `cur`. Both sides pass through `comparable`, so a condition that two writers print in two forms
 * gives no statement.
 */
export async function diffFromKit(prev: Record<string, unknown>, cur: Snapshot): Promise<string[]> {
  const api = await kit();
  return (await kitDiff(api, comparable(prev as unknown as KitSchema), comparable(kitJson(api, cur)))).map(withoutSchema);
}

/**
 * A drizzle-kit statement without its `"public".` qualifier (a foreign key target, an enum type).
 * The snapshot tables are all in `public` for drizzle-kit, so the qualifier names no real choice.
 * Without it, the `search_path` of the connection (`db.schema`) picks the schema at migrate time.
 */
export function withoutSchema(statement: string): string {
  return statement.replaceAll('"public".', '');
}

/** The snapshot that the last `lw db diff` wrote, kept in `<dir>/meta/snapshot.json`. */
export function diffStatePath(dir: string): string {
  return join(dir, 'meta', 'snapshot.json');
}

/** The snapshot of the last diff, or null before the first diff. A broken file throws `kernel.fs.json`. */
async function readState(dir: string): Promise<Snapshot | null> {
  return (await readJsonOrNull(diffStatePath(dir))) as Snapshot | null;
}

/** The statements of a migration file. A part with only `--` comment lines (an empty `lw db create` file) runs nothing. */
export function splitStatements(text: string): string[] {
  return text
    .split(STATEMENT_BREAKPOINT)
    .map((s) => s.trim())
    .filter((s) => s.split('\n').some((line) => line.trim() !== '' && !line.trim().startsWith('--')));
}

/** The first line of a migration file that runs outside a transaction. */
const NO_TRANSACTION = /^-- lw:no-transaction[ \t]*(?:\r?\n|$)/;

/** False for a migration file whose first line is `-- lw:no-transaction`. */
export function inTransaction(text: string): boolean {
  return !NO_TRANSACTION.test(text);
}

/** The SQL files in a migration folder, sorted by name. A missing folder has none. */
export async function migrationFiles(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('db.migrations.read', `Cannot read migration folder ${dir}.`, { cause, context: { dir } });
  }
  return names.filter((n) => n.endsWith('.sql')).sort();
}

const NAME = /^[a-z0-9][a-z0-9_]*$/;

/** Throws `db.diff.name` for a migration name that is not lower case letters, digits and "_". */
export function checkMigrationName(name: string): void {
  if (!NAME.test(name)) {
    throw new LaunchwrightError('db.diff.name', `Migration name "${name}" is invalid. Use lower case letters, digits and "_".`, { context: { name } });
  }
}

/** The next free migration file of `dir` for `name`: `<dir>/<n>_<name>.sql`, `n` one after the highest. */
async function nextMigrationFile(dir: string, name: string): Promise<string> {
  const last = (await migrationFiles(dir)).map((f) => Number.parseInt(f, 10)).filter((n) => Number.isFinite(n));
  const next = last.length > 0 ? Math.max(...last) + 1 : 0;
  return join(dir, `${String(next).padStart(4, '0')}_${name}.sql`);
}

/**
 * `lw db create <name>`: writes an empty `<dir>/<n>_<name>.sql` for hand-written SQL, such as a
 * data change. It does not touch the diff state, so the next `lw db diff` still compares against
 * the last diff. Separate statements with `--> statement-breakpoint` lines.
 */
export async function createMigration(opts: { dir: string; name: string }): Promise<string> {
  checkMigrationName(opts.name);
  const file = await nextMigrationFile(opts.dir, opts.name);
  // The header must not hold the breakpoint marker itself, or `migrate()` splits the comment.
  await writeText(file, `-- ${opts.name}: hand-written SQL. Put a statement-breakpoint line (as lw db diff writes) between two statements.\n`);
  return file;
}

/**
 * The statements that `lw db diff` would write for `snapshot`: the change from the snapshot of the
 * last diff in `dir`, else from the last snapshot of the `adopt` history, else from an empty schema.
 * `lw db diff --check` reads them and writes nothing.
 */
export async function pendingDiff(opts: { dir: string; snapshot: Snapshot; adopt?: AdoptConfig | undefined }): Promise<string[]> {
  const state = await readState(opts.dir);
  const kit = kitAdopt(opts.adopt);
  return state === null && kit ? diffFromKit(await lastKitSnapshot(kit.folder), opts.snapshot) : diffSnapshots(state ?? EMPTY_SNAPSHOT, opts.snapshot);
}

/**
 * `lw db diff <name>`: writes `<dir>/<n>_<name>.sql` with the change from the
 * snapshot of the last diff to `snapshot`, and stores `snapshot` as the new state. Before the first
 * diff, the start is the last snapshot of the `adopt` history, else an empty schema.
 * Writes nothing and gives `file: null` when there is no change.
 */
export async function writeDiff(opts: { dir: string; name: string; snapshot: Snapshot; adopt?: AdoptConfig | undefined }): Promise<{ file: string | null; statements: string[] }> {
  checkMigrationName(opts.name);
  const statements = await pendingDiff(opts);
  if (statements.length === 0) return { file: null, statements };
  const file = await nextMigrationFile(opts.dir, opts.name);
  await writeText(file, `${statements.join(`\n${STATEMENT_BREAKPOINT}\n`)}\n`);
  await writeText(diffStatePath(opts.dir), `${JSON.stringify(opts.snapshot, null, 2)}\n`);
  return { file, statements };
}
