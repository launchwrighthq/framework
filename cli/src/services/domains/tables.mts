// Table ownership: the schema files of packages/db, the module that owns each one, and the
// generated Python tables of config key db.python.tables.
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { moduleKeyLiteral } from '../../config-literal.mts';
import { isFile } from '../../files.mts';
import { PROJECT_MARKER } from '../../project.mts';
import type { ProjectFiles } from './project-files.mts';
import { type DomainFinding, type DomainModule, MANIFEST } from './types.mts';

const SCHEMA_FILE = /^packages\/db\/src\/schema\/([^/]+)\.m?ts$/;

/** The schema files by name: `packages/db/src/schema/<name>.mts`, the aggregate `index` left out. */
export function schemaFiles(files: ProjectFiles): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of files.ts) {
    const name = SCHEMA_FILE.exec(file)?.[1];
    if (name !== undefined && name !== 'index') out.set(name, file);
  }
  return out;
}

/** The schema file name of a TS import target, or undefined. */
export function schemaOfTsTarget(target: string): string | undefined {
  const name = SCHEMA_FILE.exec(target)?.[1];
  return name === 'index' ? undefined : name;
}

/** The owner of each schema file: the first module whose `tables` lists it. */
export function owners(modules: DomainModule[]): Map<string, DomainModule> {
  const out = new Map<string, DomainModule>();
  for (const m of modules) for (const t of m.tables) if (!out.has(t)) out.set(t, m);
  return out;
}

export function ownerFindings(modules: DomainModule[], schema: Map<string, string>): DomainFinding[] {
  const owner = owners(modules);
  const out: DomainFinding[] = [];
  for (const m of modules) {
    for (const t of m.tables) {
      const first = owner.get(t) as DomainModule;
      if (first !== m) out.push({ file: `${m.dir}/${MANIFEST}`, rule: 'domain.table.shared', target: t, message: `tables lists ${t}, which module ${first.name} (${first.dir}/) lists too; a schema file has one owner` });
    }
  }
  if (modules.length === 0) return out;
  for (const [name, file] of schema) {
    if (!owner.has(name)) out.push({ file, rule: 'domain.table.owner', level: 'warning', target: name, message: `schema file ${name} has no owner; add "${name}" to tables in the ${MANIFEST} of the module that owns it` });
  }
  return out;
}

export interface PythonTables {
  /** The aggregate tables file, project-relative. */
  aggregate: string;
  /** The folder of the per-schema files: `<dir>/tables`. */
  dir: string;
}

/** The generated Python tables of config key `db.python.tables`, or undefined without the key. */
export async function pythonTables(root: string): Promise<PythonTables | undefined> {
  const config = join(root, PROJECT_MARKER);
  if (!(await isFile(config))) return undefined;
  const python = moduleKeyLiteral(await readFile(config, 'utf8'), 'db', 'python') as { tables?: unknown } | undefined;
  if (typeof python?.tables !== 'string') return undefined;
  const aggregate = posix.normalize(python.tables.replace(/^\.\//, ''));
  return { aggregate, dir: `${posix.dirname(aggregate)}/tables` };
}

/** The split file of the shared `metadata` and the framework tables. Any module may import it. */
const SHARED_SPLIT_FILE = '_base';

/**
 * The schema file name of a Python import target in `<dir>/tables/<file>.py`, or undefined. The
 * package file `__init__.py` and the shared `_base.py` name no schema file.
 */
export function schemaOfPyTarget(target: string, tables: PythonTables | undefined): string | undefined {
  if (tables === undefined || posix.dirname(target) !== tables.dir || !target.endsWith('.py')) return undefined;
  const name = posix.basename(target, '.py');
  return name === '__init__' || name === SHARED_SPLIT_FILE ? undefined : name;
}

/**
 * True when a Python import target re-exports every table: the aggregate file, or the package
 * `<dir>/tables/__init__.py`, which Python finds for `<pkg>.tables` before the aggregate file.
 */
export function isAggregatePyTarget(target: string, tables: PythonTables | undefined): boolean {
  return tables !== undefined && (target === tables.aggregate || target === `${tables.dir}/__init__.py`);
}
