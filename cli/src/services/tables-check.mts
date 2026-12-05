// The tables rule of `lw check`: with config key `db.python.tables`,
// the file must equal the `tables.py` that `lw db tables` renders from `contracts/db/snapshot.json`.
// The renderer is `@launchwrighthq/db` of the project and `launchwright.db` through `uv run`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PythonRunner, TablesPyDrift, TablesPyOptions } from '@launchwrighthq/db';
import { messageOf } from '@launchwrighthq/kernel';
import type { ProjectFinding } from '../commands/check.mts';
import { moduleKeyLiteral } from '../config-literal.mts';
import { isFile } from '../files.mts';
import { importFrom } from '../loader.mts';
import { PROJECT_MARKER } from '../project.mts';

/** The functions of `@launchwrighthq/db` that the rule calls. */
export interface TablesCheckDb {
  checkTablesPy(opts: TablesPyOptions): Promise<TablesPyDrift[]>;
  driftMessage(d: TablesPyDrift): string;
}

export interface TablesCheckOptions {
  /** Loads the db package. Default: `@launchwrighthq/db` as the project resolves it. */
  loadDb?: () => Promise<TablesCheckDb>;
  /** Runs the renderer. Default: `uv run --no-sync python` in the project folder. */
  python?: PythonRunner;
}

const RULE = 'db.tables.stale';

/**
 * The finding `db.tables.stale` when `db.python.tables` differs from the snapshot render. None
 * without the key. A db package that does not load gives a warning; a failed render gives an error.
 */
export async function checkDbTables(root: string, opts: TablesCheckOptions = {}): Promise<ProjectFinding[]> {
  const file = join(root, PROJECT_MARKER);
  if (!(await isFile(file))) return [];
  const python = moduleKeyLiteral(await readFile(file, 'utf8'), 'db', 'python') as { tables?: unknown } | undefined;
  const tables = python?.tables;
  if (typeof tables !== 'string') return [];
  let db: TablesCheckDb;
  try {
    db = await (opts.loadDb ?? (async () => (await importFrom(root, '@launchwrighthq/db')) as unknown as TablesCheckDb))();
  } catch (cause) {
    return [{ file: PROJECT_MARKER, rule: RULE, level: 'warning', message: `cannot check db.python.tables: ${messageOf(cause)}` }];
  }
  let drift: TablesPyDrift[];
  try {
    drift = await db.checkTablesPy({ cwd: root, config: { db: { python: { tables } } }, python: opts.python });
  } catch (cause) {
    return [{ file: tables, rule: RULE, message: `cannot render tables.py: ${messageOf(cause)}` }];
  }
  return drift.map((d) => ({ file: d.file, rule: RULE, message: `${db.driftMessage(d)}; run lw db tables` }));
}
