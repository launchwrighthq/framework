// `lw tenant adopt`: the migrations that turn the tables of a single-tenant project into tenant
// tables. It reads the declarations and the snapshot of the last diff, and opens no database.
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { collectSnapshot, createMigration, diffSnapshots, migrationFiles, type RenameBy, type Snapshot, type TableMap } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readJsonOrNull } from '@launchwrighthq/kernel/fs';
import { planAdopt } from './adopt-plan.mts';
import { adoptMigrations, dropDefaultMigration, type MigrationText, tablesWithDefault } from './adopt-sql.mts';

export interface TenantCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config sections. Section `db` gives the migration folder and the table map. */
  config?: Record<string, unknown>;
  /** The schema sources of the project: file paths and package specifiers. */
  sources?: string[];
}

interface DbSection {
  migrations?: string;
  tables?: TableMap;
  renameBy?: RenameBy;
  defaultTenant?: boolean;
}

const dbSection = (opts: TenantCommandOptions): DbSection => (opts.config?.db ?? {}) as DbSection;
const migrationsDir = (opts: TenantCommandOptions): string => resolve(opts.cwd, dbSection(opts).migrations ?? 'packages/db/migrations');

/** The file where `lw db diff` keeps the snapshot of its last run. */
const stateFile = (dir: string): string => join(dir, 'meta', 'snapshot.json');

async function lastSnapshot(dir: string): Promise<Snapshot> {
  const state = (await readJsonOrNull(stateFile(dir))) as Snapshot | null;
  if (state !== null) return state;
  throw new LaunchwrightError(
    'tenancy.adopt.state',
    `${stateFile(dir)} does not exist, so the schema before the tenants is unknown. Run lw db diff on the schema without tenant: true, then run lw tenant adopt.`,
    { context: { dir } },
  );
}

async function writeMigrations(dir: string, files: MigrationText[], opts: TenantCommandOptions): Promise<void> {
  for (const f of files) {
    const path = await createMigration({ dir, name: f.name });
    await writeFile(path, f.text);
    opts.out(`wrote ${relative(opts.cwd, path)}`);
  }
}

/** Writes the conversion migrations. Exit code 1 when a person must change something first; then it writes nothing. */
export async function adoptTenants(opts: TenantCommandOptions): Promise<number> {
  const dir = migrationsDir(opts);
  const { tables = {}, renameBy, defaultTenant } = dbSection(opts);
  const prev = await lastSnapshot(dir);
  const cur = await collectSnapshot(opts.sources ?? [], { cwd: opts.cwd, tables, renameBy });
  const plan = planAdopt(prev, cur);
  if (plan.manual.length > 0) {
    opts.err('tenancy.adopt.manual: nothing was written. Change this by hand first:');
    for (const line of plan.manual) opts.err(line);
    return 1;
  }
  if (plan.tables.length === 0) {
    opts.out('no table becomes a tenant table, no migration written');
    return 0;
  }
  const rest = await diffSnapshots(plan.after, cur);
  await writeMigrations(dir, adoptMigrations(plan), opts);
  await writeFile(stateFile(dir), `${JSON.stringify(plan.after, null, 2)}\n`);
  opts.out(`converted ${plan.tables.map((t) => t.table).join(', ')}; no database changed`);
  if (rest.length > 0) opts.out(`the schema has other changes (${rest.length} statements): run lw db diff <name>`);
  if (defaultTenant === true) opts.out('remove db.defaultTenant from the config in this release: the tenancy module does not boot with it and a tenant table');
  if (plan.tables.some((t) => t.column)) opts.out('in the next release, run lw tenant adopt --drop-default');
  return 0;
}

/** Writes the migration that drops the default of each converted table. */
export async function dropTenantDefault(opts: TenantCommandOptions): Promise<number> {
  const dir = migrationsDir(opts);
  const texts: string[] = [];
  for (const file of await migrationFiles(dir)) texts.push(await readFile(join(dir, file), 'utf8'));
  const tables = tablesWithDefault(texts);
  if (tables.length === 0) opts.out('no tenant column has a default, no migration written');
  await writeMigrations(dir, dropDefaultMigration(tables), opts);
  return 0;
}
