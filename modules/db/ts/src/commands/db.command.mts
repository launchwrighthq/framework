// `lw db`: merge the schema, write a migration, apply migrations, list pending migrations, reset the
// database, run the seeds, adopt a database from a baseline, import a SQLAlchemy schema and
// write the Python tables.py.
import { join, relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type CommandArgs, type CommandArgsSpec, parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { type AdoptConfig, adoptConfig, type DbConfig, dbConfig, toolTimeoutMs } from '../config.mts';
import { withEnvUrl } from '../services/env-url.mts';
import { adoptBaseline, type ScratchDb } from '../services/baseline.mts';
import { createDb, type Db } from '../services/client.mts';
import { checkMigrationName, createMigration, pendingDiff, writeDiff } from '../services/diff.mts';
import { type ImportRunner, parseImported, readGroups, uvImporterWith } from '../services/importer.mts';
import { adoptedLine, migrate, type MigrateResult, migrationLine, migrationsTable, pendingMigrations, resetSchema, unknownMigrations } from '../services/migrate.mts';
import { pgDump, scratchDatabase } from '../services/pg-tools.mts';
import { type AskLine, askLine, RESET_WORD, resetAsks, resetTarget } from '../services/reset.mts';
import { runSeeds, seedNames } from '../services/seed.mts';
import { type RenameBy, type TableMap } from '../services/names.mts';
import { collectSnapshot, mtsFiles, type Snapshot, writeSchema, writeText } from '../services/snapshot.mts';
import { DEFAULT_TENANT_ID } from '../services/tenant.mts';
import { ambientTenant, asTenant, checkTenantId, runInTenantFrame } from '../services/tenant-context.mts';
import { planImport } from '../services/table-source.mts';
import { driftMessage, type PythonRunner, readSnapshotFile, tablesPyDrift, tablesPyFiles, tablesPyPath } from '../services/tables-py.mts';

export interface DbCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config. Section `db` gives the driver, the URL, the table map and the migration folder. */
  config?: Record<string, unknown>;
  /**
   * The schema sources: file paths and package specifiers such as `@launchwrighthq/auth/schema`.
   * Default: the `.mts` files in `packages/db/src/schema/` and `packages/db/src/extend/`.
   */
  sources?: string[];
  /** Opens the database for `migrate`, `pending`, `reset` and `seed`. Default: `createDb` from config `db`. */
  connect?: (cfg: DbConfig) => Promise<Db>;
  /** The environment of the driver picks (`lw --env <name>`). `reset` asks for a typed word outside `local` and `test`. Default `local`. */
  env?: string;
  /** Reads the typed word of `reset`. Default: a line of stdin, a terminal or a pipe. */
  ask?: AskLine;
  /** The values of the env file of `env`. A `pg` section without `db.url` takes their `DATABASE_URL`, as `lw dev` does. */
  envValues?: Record<string, string>;
  /** The schema-only dump of `db` for `adopt`, without the tables in `exclude`. Default: `pg_dump` on `db.url`. */
  dumpSchema?: (db: Db, exclude: string[]) => Promise<string>;
  /** Makes the scratch database of `adopt`, on the server of `scratchUrl` when given. Default: a new database on the server of `db.url`. */
  scratch?: (target: Db, cfg: DbConfig, scratchUrl?: string) => Promise<ScratchDb>;
  /** Runs the importer for `import`. Default: `uv run python -m launchwright.db.commands.import_command`. */
  importer?: ImportRunner;
  /** Runs the renderer of `tables.py` for `tables` and `schema`. Default: `uv run --no-sync python` in the project folder. */
  python?: PythonRunner;
}

const USAGE = [
  'usage: lw db schema          merge the tables into packages/db/.lw/schema.gen.mts and contracts/db/snapshot.json,',
  '                             and write tables.py when db.python.tables is set',
  '       lw db tables [--check]',
  '                             write tables.py from contracts/db/snapshot.json to db.python.tables (default: each',
  '                             folder of contract.python, else each package of a Python app); --check writes nothing',
  '       lw db diff <name>     write packages/db/migrations/<n>_<name>.sql for the change since the last diff',
  '       lw db diff --check    write nothing; exit 1 when the schema has a change that no migration holds',
  '       lw db migrate         apply the pending migrations under the migration lock',
  '       lw db pending         list the pending migrations; exit 1 when there is one, and exit 3 when the',
  '                             database holds a migration that the folder lacks',
  '       lw db create <name>   write an empty packages/db/migrations/<n>_<name>.sql for hand-written SQL',
  '       lw db reset           drop every table and apply the migrations again; it asks for the word DELETE in each',
  '                             environment except local and test, and in local when the database is on another machine',
  '       lw db adopt --baseline [--check | --force-record] [--exclude-table <name>]... [--pg-dump <program>] [--scratch-url <url>]',
  '                             record the baseline migrations (db.adopt.through) on a database with an equal schema;',
  '                             --scratch-url names the server of the scratch database (default: the server of db.url);',
  '                             --force-record records the baseline also on a different schema and prints the diff',
  '       lw db import --from-sqlalchemy <module:metadata> --app <app> --out <dir> [--group <map file>]',
  '                             write one table() file per group from a SQLAlchemy MetaData',
  '       lw db seed [name...] [--tenant <uuid>]',
  '                             run packages/db/seeds/<name>.mts, all of them in name order when none is named;',
  '                             --tenant runs them in that tenant (default: the tenant of db.defaultTenant)',
];

/** `rest` parsed with `spec`. Throws UsageError for an unknown flag, or for more than `max` positionals. */
function parseRest<V extends string = never, S extends string = never, R extends string = never>(rest: string[], spec: CommandArgsSpec<V, S, R>, max = 0): CommandArgs<V, S, R> {
  const parsed = parseCommandArgs(spec, rest);
  const extra = parsed.positionals[max];
  if (extra !== undefined) throw new UsageError(`unknown argument ${extra}`, { context: { arg: extra } });
  return parsed;
}

/** `path` from the project folder, for an output line. */
function show(opts: DbCommandOptions, path: string): string {
  return relative(opts.cwd, path) || path;
}

function seedsDir(opts: DbCommandOptions): string {
  return join(opts.cwd, 'packages/db/seeds');
}

async function sourcesOf(opts: DbCommandOptions): Promise<string[]> {
  if (opts.sources) return opts.sources;
  const root = join(opts.cwd, 'packages/db/src');
  return [...(await mtsFiles(join(root, 'schema'))), ...(await mtsFiles(join(root, 'extend')))];
}

/** The table map of config `db.tables` and how it applies (`db.renameBy`), for the snapshot. */
function namesOf(opts: DbCommandOptions): { tables: TableMap; renameBy: RenameBy | undefined } {
  const section = (opts.config?.db ?? {}) as { tables?: TableMap; renameBy?: RenameBy };
  return { tables: section.tables ?? {}, renameBy: section.renameBy };
}

function migrationsDir(opts: DbCommandOptions): string {
  const section = (opts.config?.db ?? {}) as { migrations?: string };
  return resolve(opts.cwd, section.migrations ?? 'packages/db/migrations');
}

/**
 * Config `db.adopt`, a drizzle-kit folder resolved against the project folder. The folder must not be
 * the migration folder, or `migrate` would apply the drizzle-kit files a second time as Launchwright files.
 */
function adoptOf(opts: DbCommandOptions): AdoptConfig | undefined {
  const raw = (opts.config?.db as { adopt?: unknown } | undefined)?.adopt;
  if (raw === undefined) return undefined;
  const parsed = adoptConfig.safeParse(raw);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => `db.adopt.${i.path.join('.')} ${i.message}`);
    throw new LaunchwrightError('db.adopt.config', `Config key db.adopt is invalid: ${keys.join('; ')}`, { context: { keys } });
  }
  if (parsed.data.from === 'baseline') return parsed.data;
  const folder = resolve(opts.cwd, parsed.data.folder);
  if (folder === migrationsDir(opts)) {
    throw new LaunchwrightError('db.adopt.folder', `db.adopt.folder is the migration folder ${folder}. Move the drizzle-kit history to a folder of its own.`, {
      context: { folder },
    });
  }
  return { ...parsed.data, folder };
}

/** Prints the baseline line of `db.adopt` when this run wrote the baseline. */
function printAdopted(result: MigrateResult, opts: DbCommandOptions): void {
  if (result.adopted) opts.out(adoptedLine(result.adopted));
}

/** The parsed config section `db`. Undefined after it printed what is wrong. */
function dbConfigOf(opts: DbCommandOptions): DbConfig | undefined {
  const parsed = dbConfig.safeParse(withEnvUrl(opts.config?.db ?? {}, opts.envValues ?? {}));
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues) opts.err(`config key db.${issue.path.join('.')} ${issue.message}`);
  return undefined;
}

async function withDb<T>(opts: DbCommandOptions, fn: (db: Db, cfg: DbConfig) => Promise<T>): Promise<T | number> {
  const cfg = dbConfigOf(opts);
  if (cfg === undefined) return 2;
  const db = await (opts.connect ?? createDb)(cfg);
  try {
    return await fn(db, cfg);
  } finally {
    await db.close();
  }
}

/** `program` (a pg_dump) on the database of `cfg`. A config without `db.url` throws `db.adopt.driver`. */
function defaultDump(cfg: DbConfig, program: string): (db: Db, exclude: string[]) => Promise<string> {
  return (db, exclude) => {
    if (!cfg.url) throw new LaunchwrightError('db.adopt.driver', 'lw db adopt --baseline needs driver pg with db.url, for pg_dump.');
    return pgDump(cfg.url, db.schema, exclude, program, cfg.toolTimeoutMs);
  };
}

const ADOPT_USAGE = 'usage: lw db adopt --baseline [--check | --force-record] [--exclude-table <name>]... [--pg-dump <program>] [--scratch-url <url>]';

/** Prints the differing lines of a baseline compare. */
function printDiff(result: { lines: string[]; total: number }, outcome: string, opts: DbCommandOptions): void {
  opts.err(`db.adopt.different: the database schema differs from the baseline in ${result.total} lines; ${outcome}.`);
  opts.err(`the first ${result.lines.length} lines ("-" only in the baseline, "+" only in the database):`);
  for (const line of result.lines) opts.err(line);
}

/** `lw db adopt --baseline [--check | --force-record] [--exclude-table <name>]... [--pg-dump <program>] [--scratch-url <url>]`. */
async function adoptCommand(rest: string[], opts: DbCommandOptions): Promise<number> {
  const f = parseRest(rest, { values: ['pg-dump', 'scratch-url'], switches: ['baseline', 'check', 'force-record'], repeated: ['exclude-table'] });
  const force = f.switches.has('force-record');
  if (!f.switches.has('baseline')) {
    if (force) opts.err('--force-record needs --baseline.');
    opts.err(ADOPT_USAGE);
    return 2;
  }
  const check = f.switches.has('check');
  if (check && force) {
    opts.err('--check writes nothing and --force-record records the baseline. Pass one of them.');
    opts.err(ADOPT_USAGE);
    return 2;
  }
  const program = f.values['pg-dump'] ?? 'pg_dump';
  const scratchUrl = f.values['scratch-url'];
  const adopt = adoptOf(opts);
  if (adopt?.from !== 'baseline') {
    throw new LaunchwrightError('db.adopt.config', 'lw db adopt --baseline needs config db.adopt = { from: "baseline", through: "<last baseline file>" }.');
  }
  const exclude = f.lists['exclude-table'];
  const result = await withDb(opts, (target, cfg) =>
    adoptBaseline({
      target,
      dumpTarget: () => (opts.dumpSchema ?? defaultDump(cfg, program))(target, [migrationsTable(cfg.tables), ...exclude]),
      scratch: () => (opts.scratch ? opts.scratch(target, cfg, scratchUrl) : scratchDatabase(target, cfg, opts.connect ?? createDb, program, scratchUrl)),
      dir: migrationsDir(opts),
      through: adopt.through,
      check,
      force,
    }),
  );
  if (typeof result === 'number') return result;
  if (!result.equal && !force) {
    printDiff(result, 'nothing changed', opts);
    return 1;
  }
  if (!result.equal) {
    printDiff(result, result.recorded ? '--force-record recorded the baseline anyway' : 'the baseline is already recorded', opts);
    if (result.recorded) opts.out(`recorded the baseline as applied: ${result.baseline.join(', ')}`);
    return 0;
  }
  if (result.recorded) opts.out(`recorded the baseline as applied: ${result.baseline.join(', ')}`);
  else opts.out(result.already ? 'the baseline is already recorded' : 'the database schema equals the baseline');
  opts.out(`fingerprint sha256:${result.fingerprint}`);
  return 0;
}

/**
 * The folder of app `name`: `apps.<name>.path` of the config, else `apps/<name>`. The CLI passes
 * section `apps` resolved, as a list of apps; a config read as written has an object by name.
 */
function appFolder(opts: DbCommandOptions, name: string): string {
  const section = opts.config?.apps;
  if (section === undefined) return resolve(opts.cwd, join('apps', name));
  const apps: { name: string; path?: string }[] = Array.isArray(section)
    ? (section as { name: string; path?: string }[])
    : Object.entries(section as Record<string, { path?: string }>).map(([n, a]) => ({ ...a, name: n }));
  const app = apps.find((a) => a.name === name);
  if (app === undefined) {
    throw new LaunchwrightError('db.import.app', `The config has no app ${name}. Name one of: ${apps.map((a) => a.name).join(', ')}.`, { context: { app: name } });
  }
  return resolve(opts.cwd, app.path ?? join('apps', name));
}

/** `lw db import --from-sqlalchemy <module:metadata> --app <app> --out <dir> [--group <map file>]`. */
async function importCommand(rest: string[], opts: DbCommandOptions): Promise<number> {
  const { 'from-sqlalchemy': target, app, out, group } = parseRest(rest, { values: ['from-sqlalchemy', 'app', 'out', 'group'] }).values;
  if (!target || !app || !out) {
    opts.err('usage: lw db import --from-sqlalchemy <module:metadata> --app <app> --out <dir> [--group <map file>]');
    return 2;
  }
  const groups = group === undefined ? undefined : await readGroups(resolve(opts.cwd, group));
  const timeoutMs = toolTimeoutMs.parse((opts.config?.db as { toolTimeoutMs?: unknown } | undefined)?.toolTimeoutMs);
  const schema = parseImported(await (opts.importer ?? uvImporterWith(timeoutMs))(target, appFolder(opts, app)));
  const dbSchema = (opts.config?.db as { schema?: string } | undefined)?.schema;
  const plan = planImport(schema, { target, ...(groups ? { groups } : {}), ...(dbSchema ? { schema: dbSchema } : {}) });
  for (const file of plan.files) {
    const path = resolve(opts.cwd, out, file.file);
    await writeText(path, file.text);
    opts.out(`wrote ${relative(opts.cwd, path)} (${file.tables.length} tables)`);
  }
  for (const u of plan.unsupported) {
    opts.out(`unsupported ${u.kind} ${u.name ?? '(no name)'}${u.table ? ` of table ${u.table}` : ''}: write it in a raw SQL migration (lw db create)`);
  }
  for (const n of schema.shortened) {
    opts.out(`shortened ${n.kind} ${n.full} of table ${n.table} to ${n.name}: Postgres keeps 63 bytes of a name`);
  }
  return 0;
}

function tablesPyOf(snapshot: Snapshot, opts: DbCommandOptions): Promise<Map<string, string>> {
  return tablesPyFiles(snapshot, { cwd: opts.cwd, config: opts.config, python: opts.python });
}

async function writeFiles(files: Map<string, string>, opts: DbCommandOptions): Promise<void> {
  for (const [file, text] of files) {
    await writeText(resolve(opts.cwd, file), text);
    opts.out(`wrote ${file}`);
  }
}

/** `lw db tables [--check]`. */
async function tablesCommand(rest: string[], opts: DbCommandOptions): Promise<number> {
  const check = parseRest(rest, { switches: ['check'] }).switches.has('check');
  const files = await tablesPyOf(await readSnapshotFile(opts.cwd), opts);
  if (files.size === 0) {
    throw new LaunchwrightError('db.tables.target', 'No tables.py target: set db.python.tables, or add a Python app with a package in <app>/src/.');
  }
  if (!check) {
    await writeFiles(files, opts);
    return 0;
  }
  const drift = await tablesPyDrift(files, opts.cwd);
  for (const d of drift) opts.err(`db.tables.stale: ${driftMessage(d)}. Run lw db tables.`);
  if (drift.length === 0) opts.out(`tables.py is current: ${[...files.keys()].join(', ')}`);
  return drift.length === 0 ? 0 : 1;
}

/** `lw db diff --check`: writes nothing, prints each pending statement and exits 1 when there is one. */
async function diffCheckCommand(positionals: string[], opts: DbCommandOptions): Promise<number> {
  if (positionals.length > 0) {
    opts.err('usage: lw db diff --check');
    return 2;
  }
  const snapshot = await collectSnapshot(await sourcesOf(opts), { cwd: opts.cwd, ...namesOf(opts) });
  const statements = await pendingDiff({ dir: migrationsDir(opts), snapshot, adopt: adoptOf(opts) });
  if (statements.length === 0) {
    opts.out('no schema change: the migrations match the schema');
    return 0;
  }
  opts.err(`db.diff.pending: the schema has ${statements.length} statements that no migration holds. Run lw db diff <name>.`);
  for (const statement of statements) opts.err(statement);
  return 1;
}

/** `lw db schema`, and `lw db diff <name>` when `name` is given: merge the schema, then write the migration. */
async function schemaCommand(name: string | undefined, opts: DbCommandOptions): Promise<number> {
  if (name) checkMigrationName(name);
  const adopt = name ? adoptOf(opts) : undefined;
  const snapshot = await collectSnapshot(await sourcesOf(opts), { cwd: opts.cwd, ...namesOf(opts) });
  const file = await writeSchema(snapshot, { cwd: opts.cwd });
  opts.out(`wrote ${show(opts, file)} (${snapshot.tables.length} tables)`);
  if (tablesPyPath(opts.config) !== undefined) await writeFiles(await tablesPyOf(snapshot, opts), opts);
  if (!name) return 0;
  const diff = await writeDiff({ dir: migrationsDir(opts), name, snapshot, adopt });
  opts.out(diff.file ? `wrote ${show(opts, diff.file)} (${diff.statements.length} statements)` : 'no schema change, no migration written');
  return 0;
}

/** Prints the environment, the host and the database of a reset, and gives true when the user types the word. */
async function confirmReset(env: string, cfg: DbConfig, opts: DbCommandOptions): Promise<boolean> {
  const target = resetTarget(cfg);
  if (!resetAsks(env, target)) return true;
  for (const line of ['lw db reset drops every table of this database:', `  environment: ${env}`, `  host: ${target.host}`, `  database: ${target.database}`]) opts.err(line);
  const answer = await (opts.ask ?? askLine)(`Type ${RESET_WORD} to go on: `);
  if (answer?.trim() === RESET_WORD) return true;
  opts.err(`lw db reset: ${RESET_WORD} was not typed, so nothing changed`);
  return false;
}

/** `lw db reset`. */
async function resetCommand(opts: DbCommandOptions): Promise<number> {
  const env = opts.env ?? 'local';
  const cfg = dbConfigOf(opts);
  if (cfg === undefined || !(await confirmReset(env, cfg, opts))) return 2;
  const adopt = adoptOf(opts);
  const result = await withDb(opts, async (db) => {
    await resetSchema(db, { adopt });
    return migrate(db, migrationsDir(opts), { adopt });
  });
  if (typeof result === 'number') return result;
  printAdopted(result, opts);
  opts.out(`reset the ${env} database; applied ${result.applied.length > 0 ? result.applied.join(', ') : 'no migrations'}`);
  return 0;
}

async function run(args: string[], opts: DbCommandOptions): Promise<number> {
  const [subcommand, ...rest] = args;
  if (subcommand === 'schema') {
    parseRest(rest, {});
    return schemaCommand(undefined, opts);
  }
  if (subcommand === 'diff') {
    const parsed = parseRest(rest, { switches: ['check'] }, 1);
    if (parsed.switches.has('check')) return diffCheckCommand(parsed.positionals, opts);
    const name = parsed.positionals[0];
    if (!name) {
      opts.err('usage: lw db diff <name>');
      return 2;
    }
    return schemaCommand(name, opts);
  }
  if (subcommand === 'migrate') {
    parseRest(rest, {});
    const adopt = adoptOf(opts);
    const result = await withDb(opts, (db) => migrate(db, migrationsDir(opts), { adopt, onMigration: (e) => opts.out(migrationLine(e)) }));
    if (typeof result === 'number') return result;
    printAdopted(result, opts);
    if (result.applied.length === 0) opts.out('no pending migrations');
    return 0;
  }
  if (subcommand === 'create') {
    const name = parseRest(rest, {}, 1).positionals[0];
    if (!name) {
      opts.err('usage: lw db create <name>');
      return 2;
    }
    opts.out(`wrote ${show(opts, await createMigration({ dir: migrationsDir(opts), name }))}`);
    return 0;
  }
  if (subcommand === 'reset') {
    parseRest(rest, {});
    return resetCommand(opts);
  }
  if (subcommand === 'seed') {
    const dir = seedsDir(opts);
    const parsed = parseRest(rest, { values: ['tenant'] }, Infinity);
    const tenant = parsed.values.tenant === undefined ? undefined : checkTenantId(parsed.values.tenant);
    const named = parsed.positionals;
    const names = named.length > 0 ? named : await seedNames(dir);
    if (names.length === 0) {
      opts.out(`no seeds in ${show(opts, dir)}`);
      return 0;
    }
    const result = await withDb(opts, (db, cfg) => {
      const seed = (): Promise<string[]> => runSeeds(db, dir, names, opts.out);
      if (tenant !== undefined) return asTenant(tenant, seed);
      // A caller that bound a tenant, such as `lw --tenant`, keeps it.
      return ambientTenant(null).kind === 'none' ? runInTenantFrame(seed, cfg.defaultTenant ? DEFAULT_TENANT_ID : null) : seed();
    });
    if (typeof result === 'number') return result;
    opts.out(`seeded ${result.join(', ')}`);
    return 0;
  }
  if (subcommand === 'pending') {
    parseRest(rest, {});
    const adopt = adoptOf(opts);
    const dir = migrationsDir(opts);
    const result = await withDb(opts, async (db) => ({ unknown: await unknownMigrations(db, dir, { adopt }), pending: await pendingMigrations(db, dir, { adopt }) }));
    if (typeof result === 'number') return result;
    if (result.unknown.length > 0) {
      opts.err(`db.migrations.unknown: the database holds ${result.unknown.join(', ')}, which ${show(opts, dir)} lacks. Check out a commit that holds them.`);
      return 3;
    }
    for (const name of result.pending) opts.out(name);
    return result.pending.length > 0 ? 1 : 0;
  }
  if (subcommand === 'adopt') return adoptCommand(rest, opts);
  if (subcommand === 'import') return importCommand(rest, opts);
  if (subcommand === 'tables') return tablesCommand(rest, opts);
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const dbCommand = {
  name: 'db',
  summary: 'Merge the schema, write and apply migrations, list the pending ones, reset the database, run the seeds, adopt a database, import a SQLAlchemy schema, write tables.py',
  needs: [{ need: 'schemaSources', as: 'sources' }, { need: 'envFileValues', as: 'envValues' }],
  async run(args: string[], opts: DbCommandOptions): Promise<number> {
    return runCommand(() => run(args, opts), { err: opts.err, lines: USAGE, prefix: 'lw db: ', format: (e) => `${e.code}: ${e.message}` });
  },
};

export default dbCommand;
