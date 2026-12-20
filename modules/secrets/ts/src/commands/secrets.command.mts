// `lw secrets reseal`: seal the foreign values of one column, or of the columns of config
// `secrets.columns`, again with SealedBox, or run a Python reseal plan in a Python app. It prints
// row ids and counts, never a value.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { type SealedColumnConfig, type SecretsConfig, secretsConfig } from '../config.mts';
import { legacyBoxOf } from '../services/legacy-box.mts';
import { aadTemplate, PLAIN_ENCODINGS, type PlainEncoding, reseal, type ResealTarget } from '../services/reseal.mts';
import { checkSliceKeys, isAppName, isPlanRef, type PlanSpawner, ROTATE_PLAN, runPlan, spawnInheritWithin } from '../services/reseal-plan.mts';
import { SealedBox } from '../services/sealed-box.mts';
import { sealedOptionsFromEnv } from '../services/sealed-keys.mts';

/** A column of a table: the names that the SQL target reads and writes. */
export interface ResealColumn {
  table: string;
  column: string;
  id: string;
}

export interface SecretsCommandOptions {
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config. Section `secrets` gives the sealed box and the legacy readers; section `db` the database. */
  config?: Record<string, unknown>;
  /** The rows to seal again. Default: a SQL target on the database of config `db`. */
  target?: (column: ResealColumn) => Promise<ResealTarget & { close(): Promise<void> }>;
  /** The project root. The CLI gives it. Default: the current folder. */
  cwd?: string;
  /** Runs `uv` for `--plan`. Default: a child process with the terminal attached. */
  spawn?: PlanSpawner;
  /** The env slice of a Python app for `--plan`. The CLI gives it. Without it, `--plan` fails. */
  appEnv?: (app: string) => Promise<NodeJS.ProcessEnv>;
  /** The env file of the run, relative to the root, such as `.env.local`. The CLI gives it. */
  envFile?: string;
  /** The values of the env file of `--env`. The CLI gives them. */
  envFileValues?: Readonly<Record<string, string>>;
  /** The env that the env key names of `secrets.sealed.keys` read from. Default: `envFileValues` under the process env. */
  processEnv?: Readonly<Record<string, string | undefined>>;
}

const USAGE = [
  'usage: lw secrets reseal --table T --column C --from LEGACY --aad TEMPLATE [--aad-fixed] [--id COLUMN] [--plain utf8|base32|hex|base64] [--dry-run]',
  '       lw secrets reseal --configured [--only NAME]... [--dry-run]',
  '       lw secrets reseal --plan MODULE:ATTR --app APP[.PROCESS] [--columns MODULE:ATTR] [--sync] [--dry-run] [--batch-size N]',
  '  Opens each foreign v1. value of T.C with the legacy reader secrets.legacy.LEGACY and seals it again with SealedBox.',
  '  TEMPLATE holds {id}, the row id, for example integrations.api_token:{id}. --plain says how the opened bytes become text (default utf8).',
  '  --aad-fixed seals every row with TEMPLATE as one fixed AAD, for values that an app sealed so. TEMPLATE then holds no {id}.',
  '  --configured seals each column of config secrets.columns again, or each column that --only names.',
  '  --plan runs the plan MODULE:ATTR in Python in the Python app APP, with the env slice of APP.',
  '  The plan runs with uv run --no-sync, so the venv of APP stays as it is. --sync syncs the venv first.',
  '  --batch-size N reads N rows per fetch (default 1000). The batch_size of a ResealTable wins.',
  `  ${ROTATE_PLAN} seals the columns of the plan --columns again with secrets.sealed.current.`,
];

const COLUMN_FLAGS = ['table', 'column', 'id', 'from', 'aad', 'plain'] as const;

const NAME = /^[a-z_][a-z0-9_]*$/;

function usageError(message: string): UsageError {
  return new UsageError(message);
}

function identifier(text: string | undefined, flag: string, dotted = false): string {
  if (text === undefined) throw usageError(`${flag} is required`);
  const parts = dotted ? text.split('.') : [text];
  if (parts.length > 2 || !parts.every((p) => NAME.test(p))) throw usageError(`${flag} must be a lower-case SQL name${dotted ? ' (schema.table allowed)' : ''}, not ${text}`);
  return text;
}

const DB_PEER = '@launchwrighthq/db';
const ORM_PEER = 'drizzle-orm';

/** The part of `@launchwrighthq/db` that the SQL target calls. `Q` is the query that `sql` of `drizzle-orm` gives. */
export interface DbPeer<Q = object> {
  dbConfig: { parse(input: unknown): unknown };
  createDb(options: unknown): Promise<{ execute(query: Q): PromiseLike<unknown>; close(): Promise<void> }>;
}

/** The part of `drizzle-orm` that the SQL target calls. */
export interface OrmPeer<Q = object> {
  sql: {
    (strings: TemplateStringsArray, ...params: unknown[]): Q;
    join(chunks: object[], separator?: object): object;
    identifier(name: string): object;
    raw(text: string): object;
  };
}

/** The SQL target on the database of config `db`. It loads `@launchwrighthq/db` and `drizzle-orm` when it runs. */
async function sqlTarget(config: Record<string, unknown> | undefined, column: ResealColumn): Promise<ResealTarget & { close(): Promise<void> }> {
  let dbModule: DbPeer;
  let orm: OrmPeer;
  try {
    dbModule = await import(/* @vite-ignore */ DB_PEER);
    orm = await import(/* @vite-ignore */ ORM_PEER);
  } catch (cause) {
    throw new LaunchwrightError('secrets.reseal.db', 'lw secrets reseal needs the db module; run lw add db', { cause });
  }
  const db = await dbModule.createDb(dbModule.dbConfig.parse(config?.db ?? {}));
  const { sql } = orm;
  const table = sql.join(column.table.split('.').map((p) => sql.identifier(p)), sql.raw('.'));
  const col = sql.identifier(column.column);
  const id = sql.identifier(column.id);
  return {
    async read() {
      const res = (await db.execute(sql`select ${id}::text as id, ${col} as value from ${table} order by 1`)) as { rows: Array<{ id: string; value: string | null }> };
      return res.rows;
    },
    async write(rowId, from, to) {
      const res = (await db.execute(sql`update ${table} set ${col} = ${to} where ${id}::text = ${rowId} and ${col} = ${from} returning 1 as done`)) as { rows: unknown[] };
      return res.rows.length === 1;
    },
    close: () => db.close(),
  };
}

type PlanFlags = { [flag in (typeof COLUMN_FLAGS)[number] | 'plan' | 'app' | 'columns' | 'batch-size']?: string | undefined } & {
  'aad-fixed'?: boolean | undefined;
  'dry-run'?: boolean | undefined;
  sync?: boolean | undefined;
};

function batchSize(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  if (!/^\d+$/.test(text) || Number(text) < 1) throw usageError(`--batch-size must be an integer of 1 or more, not ${text}`);
  return Number(text);
}

/** Refuses the flags of the column form in the form `form`, such as `--plan`. */
function refuseColumnFlags(values: PlanFlags, form: string): void {
  const mixed = [...COLUMN_FLAGS.filter((flag) => values[flag] !== undefined), ...(values['aad-fixed'] ? ['aad-fixed'] : [])];
  if (mixed.length > 0) throw usageError(`${form} does not take ${mixed.map((f) => `--${f}`).join(', ')}`);
}

/** `--plan MODULE:ATTR --app APP`: the Python reseal of a project plan. Python prints the report. */
async function planCommand(values: PlanFlags, opts: SecretsCommandOptions): Promise<number> {
  refuseColumnFlags(values, '--plan');
  if (values.plan === undefined || !isPlanRef(values.plan)) throw usageError(`--plan must be MODULE:ATTR, for example ${ROTATE_PLAN}`);
  if (values.app === undefined || !isAppName(values.app)) throw usageError('--app must name a Python app of the apps section, or APP.PROCESS');
  if (values.columns !== undefined && !isPlanRef(values.columns)) throw usageError('--columns must be MODULE:ATTR, the plan of the sealed columns');
  if (values.plan === ROTATE_PLAN && values.columns === undefined) throw usageError(`${ROTATE_PLAN} needs --columns MODULE:ATTR, the plan of the sealed columns`);
  if (opts.appEnv === undefined) throw new LaunchwrightError('secrets.reseal.env', 'the CLI gives no env slice of the app, so --plan cannot run; update @launchwrighthq/cli');
  const run = {
    root: opts.cwd ?? process.cwd(),
    app: values.app,
    plan: values.plan,
    columns: values.columns,
    dryRun: values['dry-run'] === true,
    sync: values.sync === true,
    batchSize: batchSize(values['batch-size']),
    envFile: opts.envFile,
  };
  const env = await opts.appEnv(values.app);
  const section = secretsConfig.parse(opts.config?.secrets ?? {});
  checkSliceKeys(section.sealed?.keys ?? {}, env, values.app);
  return runPlan(run, { config: opts.config ?? {}, env, spawn: opts.spawn ?? spawnInheritWithin(section.resealTimeoutMs) });
}

/** One column of a run: the names, the legacy reader, the AAD and the plain encoding. */
interface ColumnRun {
  column: ResealColumn;
  from?: string | undefined;
  aad: string;
  aadFixed: boolean;
  plain: PlainEncoding;
}

/** The column of the flags `--table`, `--column`, `--id`, `--from`, `--aad`, `--aad-fixed` and `--plain`. */
function flagColumn(values: PlanFlags): ColumnRun {
  const column: ResealColumn = {
    table: identifier(values.table, '--table', true),
    column: identifier(values.column, '--column'),
    id: identifier(values.id ?? 'id', '--id'),
  };
  if (!values.from) throw usageError('--from is required: the name of a reader in config secrets.legacy');
  if (!values.aad) throw usageError('--aad is required, for example integrations.api_token:{id}');
  const aadFixed = values['aad-fixed'] === true;
  if (aadFixed && values.aad.includes('{id}')) throw usageError(`--aad-fixed takes a fixed AAD without {id}, not ${values.aad}`);
  const plain = (values.plain ?? 'utf8') as PlainEncoding;
  if (!PLAIN_ENCODINGS.includes(plain)) throw usageError(`--plain must be one of ${PLAIN_ENCODINGS.join(', ')}`);
  return { column, from: values.from, aad: values.aad, aadFixed, plain };
}

/** The columns of config `secrets.columns`, or of the names of `--only` in that order. */
function configuredColumns(values: PlanFlags, only: string[], cfg: SecretsConfig): ColumnRun[] {
  refuseColumnFlags(values, '--configured');
  const names = Object.keys(cfg.columns);
  if (names.length === 0) throw usageError('--configured needs config secrets.columns, which declares no column');
  const unknown = only.filter((name) => !Object.hasOwn(cfg.columns, name));
  if (unknown.length > 0) throw usageError(`--only names no column of config secrets.columns: ${unknown.join(', ')}; known: ${names.join(', ')}`);
  return (only.length > 0 ? only : names).map((name) => {
    const c = cfg.columns[name] as SealedColumnConfig;
    return { column: { table: c.table, column: c.column, id: c.id }, from: c.from, aad: c.aad, aadFixed: c.aadFixed, plain: c.plain };
  });
}

/** Seals the foreign values of each column again. Every reader and AAD is checked before the first column runs. */
async function resealColumns(runs: ColumnRun[], cfg: SecretsConfig, dryRun: boolean, opts: SecretsCommandOptions): Promise<number> {
  if (!cfg.sealed) throw new LaunchwrightError('secrets.sealed.unconfigured', 'config secrets.sealed is not set, so there is no sealed box', { context: { key: 'secrets.sealed.key' } });
  const steps = runs.map((run) => ({
    run,
    legacy: run.from === undefined ? undefined : legacyBoxOf(cfg.legacy, run.from),
    aad: run.aadFixed ? () => run.aad : aadTemplate(run.aad),
  }));
  const box = new SealedBox(sealedOptionsFromEnv(cfg.sealed, opts.processEnv ?? { ...opts.envFileValues, ...process.env }));
  let failed = 0;
  for (const { run, legacy, aad } of steps) {
    const { table, column } = run.column;
    if (run.aadFixed) opts.err('warning: a fixed AAD lets a sealed value move between rows');
    const target = await (opts.target ?? ((c: ResealColumn) => sqlTarget(opts.config, c)))(run.column);
    try {
      const report = await reseal(target, { legacy, box, aad, plain: run.plain, dryRun });
      for (const id of report.resealed) opts.out(`${dryRun ? 'would reseal' : 'resealed'} ${table}.${column} id ${id}`);
      for (const f of report.failed) opts.err(`failed ${table}.${column} id ${f.id}: ${f.code}`);
      opts.out(`${dryRun ? 'would reseal' : 'resealed'} ${report.resealed.length} values of ${table}.${column}, ${report.current} already sealed, ${report.empty} empty, ${report.failed.length} failed`);
      failed += report.failed.length;
    } finally {
      await target.close();
    }
  }
  return failed === 0 ? 0 : 1;
}

async function resealCommand(args: string[], opts: SecretsCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ values: [...COLUMN_FLAGS, 'plan', 'app', 'columns', 'batch-size'], switches: ['aad-fixed', 'dry-run', 'sync', 'configured'], repeated: ['only'] }, args);
  if (parsed.positionals.length > 0) throw usageError(`unknown argument ${parsed.positionals[0]}`);
  const values: PlanFlags = {
    ...parsed.values,
    ...(parsed.switches.has('aad-fixed') ? { 'aad-fixed': true } : {}),
    ...(parsed.switches.has('dry-run') ? { 'dry-run': true } : {}),
    ...(parsed.switches.has('sync') ? { sync: true } : {}),
  };
  const configured = parsed.switches.has('configured');
  const only = parsed.lists.only;
  if (only.length > 0 && !configured) throw usageError('--only goes with --configured');
  if (values.plan !== undefined || values.app !== undefined || values.columns !== undefined || values.sync !== undefined) {
    if (configured) throw usageError('--plan does not take --configured');
    return planCommand(values, opts);
  }
  if (values['batch-size'] !== undefined) throw usageError('--batch-size goes with --plan; the column form reads every row at once');
  const cfg = secretsConfig.parse(opts.config?.secrets ?? {});
  const runs = configured ? configuredColumns(values, only, cfg) : [flagColumn(values)];
  return resealColumns(runs, cfg, values['dry-run'] === true, opts);
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const secretsCommand = {
  name: 'secrets',
  summary: 'Seal the foreign values of a column or of the configured columns again with the sealed box, or run a Python reseal plan; no subcommand prints a value',
  needs: ['envFileConfig', 'envFileDb', 'appEnv', 'envFile', 'envFileValues'],
  async run(args: string[], opts: SecretsCommandOptions): Promise<number> {
    const [sub, ...rest] = args;
    return runCommand(async () => {
      if (sub !== 'reseal') throw usageError(sub === undefined ? 'lw secrets needs a subcommand' : `unknown subcommand ${sub}`);
      return await resealCommand(rest, opts);
    }, { err: opts.err, lines: USAGE });
  },
};

export default secretsCommand;
