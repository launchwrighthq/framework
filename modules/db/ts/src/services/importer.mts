// The input of `lw db import --from-sqlalchemy`: the JSON that
// `launchwright.db.commands.import_command` prints for a SQLAlchemy MetaData, and the group map
// file.
import { readFile } from 'node:fs/promises';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { CHILD_TIMEOUT_MS } from '../config.mts';
import { runChild } from './child.mts';

const importedColumn = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  nullable: z.boolean(),
  default: z.string().nullable(),
  primary_key: z.boolean(),
});

const importedTable = z.object({
  name: z.string().min(1),
  schema: z.string().nullable(),
  columns: z.array(importedColumn).min(1),
  checks: z.array(z.object({ name: z.string().min(1), sql: z.string().min(1) })),
  indexes: z.array(
    z.object({
      name: z.string().nullable(),
      columns: z.array(z.string()).min(1),
      unique: z.boolean(),
      where: z.string().nullable(),
      using: z.string().nullable(),
      // True for a UNIQUE constraint: the writer gives unique(), not uniqueIndex().
      constraint: z.boolean().default(false),
    }),
  ),
  foreign_keys: z.array(
    z.object({
      name: z.string().nullable(),
      columns: z.array(z.string()).min(1),
      ref_table: z.string().min(1),
      ref_columns: z.array(z.string()).min(1),
      on_delete: z.string().nullable(),
      on_update: z.string().nullable().default(null),
    }),
  ),
});

/** A Postgres enum type and its values in order. */
const importedEnum = z.object({ name: z.string().min(1), values: z.array(z.string()) });

/** An object that the snapshot cannot carry. The project writes it in one raw SQL migration. */
export const unsupportedObject = z.object({ kind: z.string(), name: z.string().nullable(), table: z.string().nullable() });
export type UnsupportedObject = z.infer<typeof unsupportedObject>;

/** A generated constraint name that Postgres shortens to 63 bytes. `full` is the name before the cut. */
export const shortenedName = z.object({ kind: z.string(), name: z.string(), full: z.string(), table: z.string() });

export const importedSchema = z.object({
  tables: z.array(importedTable),
  enums: z.array(importedEnum).default([]),
  unsupported: z.array(unsupportedObject),
  shortened: z.array(shortenedName).default([]),
});
export type ImportedSchema = z.infer<typeof importedSchema>;
/** The importer output before the defaults: `constraint`, `on_update`, `enums` and `shortened` may be absent. */
export type ImportedSchemaInput = z.input<typeof importedSchema>;
export type ImportedTable = z.infer<typeof importedTable>;
export type ImportedColumn = z.infer<typeof importedColumn>;

/** Runs the importer for `target` (`<module>:<metadata>`) in folder `cwd` and gives its stdout. */
export type ImportRunner = (target: string, cwd: string) => Promise<string>;

/** `uv run python -m launchwright.db.commands.import_command <target>` in the app folder, stopped after `timeoutMs`. */
export function uvImporterWith(timeoutMs: number): ImportRunner {
  return (target, cwd) => runChild('uv', ['run', 'python', '-m', 'launchwright.db.commands.import_command', target], { cwd, code: 'db.import.run', timeoutMs });
}

/** `uvImporterWith` and the default of `db.toolTimeoutMs`. */
export const uvImporter: ImportRunner = uvImporterWith(CHILD_TIMEOUT_MS);

/** The importer output, checked. Text that is not that JSON throws `db.import.output`. */
export function parseImported(text: string): ImportedSchema {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('db.import.output', 'The importer printed text that is not JSON.', { cause });
  }
  const parsed = importedSchema.safeParse(data);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`);
    throw new LaunchwrightError('db.import.output', `The importer output does not match the import format: ${issues.slice(0, 5).join('; ')}`, { context: { issues } });
  }
  return parsed.data;
}

const GROUP = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * The group of each table from a group map file, `{ "<group>": ["<table>", ...] }`. A table may
 * be in one group only. Throws `db.import.groups` for a bad file.
 */
export async function readGroups(path: string): Promise<Map<string, string>> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, 'utf8'));
  } catch (cause) {
    throw new LaunchwrightError('db.import.groups', `Cannot read the group map ${path} as JSON.`, { cause, context: { path } });
  }
  const parsed = z.record(z.string().regex(GROUP), z.array(z.string().min(1))).safeParse(data);
  if (!parsed.success) {
    throw new LaunchwrightError('db.import.groups', `${path} must be { "<group>": ["<table>", ...] }, groups in lower case letters, digits, "_" and "-".`, {
      context: { path },
    });
  }
  const out = new Map<string, string>();
  for (const [group, tables] of Object.entries(parsed.data)) {
    for (const t of tables) {
      const other = out.get(t);
      if (other !== undefined) {
        throw new LaunchwrightError('db.import.groups', `Table ${t} is in two groups of ${path}: ${other} and ${group}.`, { context: { path, table: t } });
      }
      out.set(t, group);
    }
  }
  return out;
}
