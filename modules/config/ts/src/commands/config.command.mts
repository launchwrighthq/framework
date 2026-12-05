// `lw config`: export the registry, and read, write and inspect the dynamic config.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { hostname, userInfo } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { createDb, type Db, type DbConfig, dbConfig, type PythonRunner } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { configSection } from '../config.mts';
import { type ConfigDocument, configDocumentDrift, configDocumentText, DEFAULT_DOCUMENT_PATH } from '../services/document.mts';
import { IMPORT_TEXT_REASON, importLegacyConfig, LEGACY_COLUMNS, type LegacyColumn, type LegacyImportOptions } from '../services/legacy-import.mts';
import { projectConfigDocument } from '../services/python-keys.mts';
import { withPythonKeys } from '../services/python-registry.mts';
import type { ConfigRegistry } from '../services/registry.mts';
import { type ConfigScope, ConfigService, NO_ROW, type ReadOptions } from '../services/service.mts';
import { renderConfigTypes } from '../services/types.mts';

export interface ConfigCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config. Section `db` opens the database; section `config` gives the machine id, channel, scopes and Python keys. */
  config?: Record<string, unknown>;
  /** The project registry. The CLI loads it from the project. */
  registry?: ConfigRegistry;
  /** Opens the database. Default: `createDb` from config `db`. */
  connect?: (cfg: DbConfig) => Promise<Db>;
  /** The actor of `set` and `reset` when `--actor` is absent. Default `cli:<os user>`. */
  actor?: string;
  /** Runs the Python key export of `lw config export`. Default `uv run --no-sync python -I` in `cwd`. */
  python?: PythonRunner;
}

/** The default output of `lw config export` when section `config` sets no `document`, in the format of `contracts/config.schema.json`. */
export const DEFAULT_EXPORT_PATH = DEFAULT_DOCUMENT_PATH;

/** The default output of `lw config types`: the typed accessors of the project registry. */
export const DEFAULT_TYPES_PATH = 'src/config.gen.mts';

const USAGE = [
  'usage: lw config export [--out <file>] [--check]               write the registry and the Python keys as a config document (default config.document)',
  '                                                               --check writes nothing and exits 1 when the file differs',
  '       lw config types [--out <file>] [--import <specifier>]    write typed accessors cfg.<section>.<key>() (default src/config.gen.mts)',
  '       lw config get <key> [--tenant <id>] [--for <scope>=<id>,...]  print the value in force as JSON',
  '       lw config set <key> <value> --reason <text> [--actor <name>] [--scope global|tenant|machine|<custom>] [--id <scope id>]',
  '                     [--expected <json> | --expected-none]      compare-and-set: the row must hold <json>, or no row',
  '       lw config reset|unset <key> --reason <text> [--actor <name>] [--scope ...] [--id <scope id>] [--expected <json> | --expected-none]',
  '       lw config list [--tenant <id>] [--for <scope>=<id>,...]  every key with its value and source',
  '       lw config history <key> [--limit <n>]                   the audit rows of a key, newest first',
  '       lw config import [--table dynamic_config] [--audit-table dynamic_config_audit|none] [--dry-run]',
  '                        [--column-map <column>=<legacy>,...] [--epoch-unit s|ms] [--scope-column <column>]',
  '                        [--rename <old>=<new> ...] [--rename-file <json file>] [--append]',
  '                                                               move legacy rows into config_overrides and config_audit',
];

const VALUES = [
  'out',
  'tenant',
  'for',
  'reason',
  'actor',
  'scope',
  'id',
  'limit',
  'import',
  'table',
  'audit-table',
  'column-map',
  'epoch-unit',
  'expected',
  'scope-column',
  'rename-file',
] as const;
/** Flags without a value. */
const SWITCHES = ['dry-run', 'check', 'expected-none', 'append'] as const;
/** Flags that can repeat. `lists` holds every value. */
const REPEATED = ['rename'] as const;

function parse(args: string[]): { positional: string[]; flags: Map<string, string>; lists: Map<string, string[]> } {
  const parsed = parseCommandArgs({ values: VALUES, switches: SWITCHES, repeated: REPEATED }, args);
  const flags = new Map<string, string>(Object.entries(parsed.values).map(([name, value]) => [name, value as string]));
  for (const name of parsed.switches) flags.set(name, 'true');
  const lists = new Map<string, string[]>(Object.entries(parsed.lists).map(([name, values]) => [name, values as string[]]));
  return { positional: parsed.positionals, flags, lists };
}

/** A value on the command line: JSON when it parses, else the text as a string. */
export function parseValue(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return text;
    throw error;
  }
}

function show(value: unknown): string {
  return value === undefined ? '(invalid)' : JSON.stringify(value);
}

async function withService<T>(opts: ConfigCommandOptions, registry: ConfigRegistry, fn: (s: ConfigService, db: Db) => Promise<T>): Promise<T | number> {
  const db = dbConfig.safeParse(opts.config?.db ?? {});
  const section = configSection.safeParse(opts.config?.config ?? {});
  if (!db.success || !section.success) {
    for (const issue of db.error?.issues ?? []) opts.err(`config key db.${issue.path.join('.')} ${issue.message}`);
    for (const issue of section.error?.issues ?? []) opts.err(`config key config.${issue.path.join('.')} ${issue.message}`);
    return 2;
  }
  const conn = await (opts.connect ?? createDb)(db.data);
  try {
    const service = new ConfigService({
      db: conn,
      registry,
      machineId: section.data.machineId ?? hostname(),
      refreshMs: 0,
      channel: section.data.channel,
      scopes: section.data.scopes,
      precedence: section.data.precedence,
    });
    await service.refresh();
    return await fn(service, conn);
  } finally {
    await conn.close();
  }
}

/** The service checks the scope name: `config.scope.invalid` for a scope the project does not have. */
function scopeOf(flags: Map<string, string>): { scope?: ConfigScope; scopeId?: string } {
  const scope = flags.get('scope');
  return { ...(scope ? { scope } : {}), ...(flags.has('id') ? { scopeId: flags.get('id') as string } : {}) };
}

/** The read of `--tenant` and `--for account=a1,group=g1`. The service checks each scope name. */
function readOf(service: ConfigService, flags: Map<string, string>): ReadOptions {
  const ids: Record<string, string> = {};
  const tenant = flags.get('tenant');
  if (tenant) ids.tenant = tenant;
  for (const pair of (flags.get('for') ?? '').split(',').filter((p) => p !== '')) {
    const at = pair.indexOf('=');
    if (at < 1 || at === pair.length - 1) throw new UsageError(`--for takes <scope>=<id> pairs, not "${pair}"`);
    ids[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return service.forScope(ids).read;
}

/** `--column-map updated_by=set_by,reason=note`: the legacy name of each import column. */
function columnMap(text: string | undefined): Partial<Record<LegacyColumn, string>> {
  const map: Partial<Record<LegacyColumn, string>> = {};
  for (const pair of (text ?? '').split(',').filter((p) => p !== '')) {
    const [column, legacy, ...rest] = pair.split('=');
    if (!LEGACY_COLUMNS.includes(column as LegacyColumn) || !legacy || rest.length > 0) {
      throw new UsageError(`--column-map takes <column>=<legacy column> pairs with a column of ${LEGACY_COLUMNS.join(', ')}, not "${pair}"`);
    }
    map[column as LegacyColumn] = legacy;
  }
  return map;
}

function epochUnit(text: string | undefined): LegacyImportOptions['epochUnit'] {
  if (text === undefined || text === 's' || text === 'ms') return text;
  throw new UsageError(`--epoch-unit takes s or ms, not "${text}"`);
}

/** `--rename old=new` (repeated) and `--rename-file <json file>`: the new key of each old key. */
async function renamesOf(cwd: string, pairs: readonly string[], file: string | undefined): Promise<Record<string, string>> {
  const renames: Record<string, string> = {};
  if (file !== undefined) {
    const path = resolve(cwd, file);
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, 'utf8'));
    } catch (cause) {
      throw new LaunchwrightError('config.import.renames', `Cannot read the rename file ${file} as JSON.`, { cause, context: { path } });
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !Object.values(raw).every((v) => typeof v === 'string')) {
      throw new LaunchwrightError('config.import.renames', `The rename file ${file} must hold one JSON object of old key to new key.`, { context: { path } });
    }
    Object.assign(renames, raw);
  }
  for (const pair of pairs) {
    const [old, key, ...rest] = pair.split('=');
    if (!old || !key || rest.length > 0) throw new UsageError(`--rename takes <old key>=<new key>, not "${pair}"`);
    renames[old] = key;
  }
  return renames;
}

/** `--expected <json>` or `--expected-none`: the compare of a set or a reset. */
function expectedOf(flags: Map<string, string>): { expected?: unknown } {
  const text = flags.get('expected');
  if (flags.has('expected-none')) {
    if (text !== undefined) throw new UsageError('give --expected or --expected-none, not both');
    return { expected: NO_ROW };
  }
  return text === undefined ? {} : { expected: parseValue(text) };
}

function change(opts: ConfigCommandOptions, flags: Map<string, string>): { actor: string; reason: string } {
  const reason = flags.get('reason');
  if (!reason) throw new UsageError('--reason is required');
  return { actor: flags.get('actor') ?? opts.actor ?? `cli:${userInfo().username}`, reason };
}

/** `lw config export --check`: exit 1 when the file differs from the document that export writes. */
async function checkDocument(opts: ConfigCommandOptions, file: string, doc: ConfigDocument): Promise<number> {
  const name = relative(opts.cwd, file) || file;
  const drift = configDocumentDrift(doc, (await readTextOrNull(file)) ?? undefined);
  if (drift === undefined) {
    opts.out(`${name} is current (${doc.entries.length} keys)`);
    return 0;
  }
  opts.err(`config.document.stale: ${name} ${drift}. Run lw config export.`);
  return 1;
}

async function run(args: string[], opts: ConfigCommandOptions): Promise<number> {
  const [subcommand, ...rest] = args;
  const { positional, flags, lists } = parse(rest);
  const own = opts.registry;
  if (!subcommand || !['export', 'types', 'get', 'set', 'reset', 'unset', 'list', 'history', 'import'].includes(subcommand)) throw new UsageError('unknown subcommand');
  if (!own) {
    opts.err('config.registry.missing: the project has no config registry to read');
    return 2;
  }

  const section = configSection.safeParse(opts.config?.config ?? {});
  if (subcommand === 'export') {
    const file = resolve(opts.cwd, flags.get('out') ?? (section.success ? section.data.document : DEFAULT_EXPORT_PATH));
    const doc = await projectConfigDocument(own, { cwd: opts.cwd, config: opts.config, python: opts.python });
    if (flags.has('check')) return checkDocument(opts, file, doc);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, configDocumentText(doc));
    opts.out(`wrote ${relative(opts.cwd, file) || file} (${doc.entries.length} keys)`);
    return 0;
  }
  if (subcommand === 'types') {
    const file = resolve(opts.cwd, flags.get('out') ?? DEFAULT_TYPES_PATH);
    const from = flags.get('import');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, renderConfigTypes(own, from ? { importFrom: from } : {}));
    opts.out(`wrote ${relative(opts.cwd, file) || file} (${own.entries.size} keys)`);
    return 0;
  }
  // An invalid section keeps the TS registry: withService reports the section issues.
  const registry = section.success ? withPythonKeys(own, { root: opts.cwd, section: section.data }) : own;
  if (subcommand === 'import') {
    const auditTable = flags.get('audit-table') ?? 'dynamic_config_audit';
    const dryRun = flags.get('dry-run') === 'true';
    const columns = columnMap(flags.get('column-map'));
    const unit = epochUnit(flags.get('epoch-unit'));
    const renames = await renamesOf(opts.cwd, lists.get('rename') ?? [], flags.get('rename-file'));
    const scopeColumn = flags.get('scope-column');
    return withService(opts, registry, async (_s, db) => {
      const report = await importLegacyConfig(db, registry, {
        table: flags.get('table') ?? 'dynamic_config',
        auditTable: auditTable === 'none' ? null : auditTable,
        dryRun,
        columns,
        renames,
        append: flags.has('append'),
        ...(unit === undefined ? {} : { epochUnit: unit }),
        ...(scopeColumn === undefined ? {} : { scopeColumn }),
      });
      for (const row of report.imported) {
        const marks = [...(row.scope === 'global' ? [] : [`${row.scope}:${row.scopeId}`]), ...(row.text ? [IMPORT_TEXT_REASON] : [])];
        opts.out(`${dryRun ? 'would import' : 'imported'} ${row.key}${marks.length > 0 ? ` (${marks.join(', ')})` : ''}`);
      }
      for (const skip of report.skipped) opts.err(`history only ${skip.key}: ${skip.why}`);
      opts.out(`${dryRun ? 'would import' : 'imported'} ${report.current.length} values and ${report.history} audit rows, ${report.skipped.length} rows in history only`);
      return 0;
    });
  }
  if (subcommand === 'list') {
    return withService(opts, registry, async (s) => {
      for (const row of s.list(readOf(s, flags))) opts.out(`${row.key} = ${show(row.value)} (${row.source}${row.invalid ? `, invalid: ${row.error ?? ''}` : ''})`);
      return 0;
    });
  }
  const key = positional[0];
  if (!key) throw new UsageError(`lw config ${subcommand} needs a key`);
  registry.entry(key);
  if (subcommand === 'get') {
    return withService(opts, registry, async (s) => {
      const read = readOf(s, flags);
      const invalid = s.invalidRow(key, read);
      if (invalid) {
        opts.out(`${JSON.stringify(invalid.stored)} (invalid: ${invalid.error ?? ''})`);
        return 0;
      }
      const row = s.list(read).find((r) => r.key === key);
      opts.out(show(row ? row.value : s.get(key, read)));
      return 0;
    });
  }
  if (subcommand === 'history') {
    const limit = flags.has('limit') ? Number(flags.get('limit')) : 20;
    if (!Number.isInteger(limit) || limit < 1) throw new UsageError('--limit must be a positive integer');
    return withService(opts, registry, async (s) => {
      for (const row of await s.history(key, { limit })) {
        const where = row.scope === 'global' ? 'global' : `${row.scope}:${row.scopeId}`;
        const to = row.reset ? 'reset' : show(row.newValue);
        opts.out(`${row.createdAt.toISOString()} ${where} ${row.oldValue === undefined ? '(none)' : show(row.oldValue)} -> ${to} by ${row.updatedBy}: ${row.reason}`);
      }
      return 0;
    });
  }
  const who = change(opts, flags);
  const where = { ...scopeOf(flags), ...expectedOf(flags) };
  if (subcommand === 'set') {
    const text = positional[1];
    if (text === undefined) throw new UsageError('lw config set needs a value');
    return withService(opts, registry, async (s) => {
      await s.set(key, parseValue(text), who.actor, who.reason, where);
      opts.out(`set ${key} (${where.scope ?? 'global'})`);
      return 0;
    });
  }
  return withService(opts, registry, async (s) => {
    const existed = await s.reset(key, who.actor, who.reason, where);
    opts.out(existed ? `reset ${key} (${where.scope ?? 'global'})` : `${key} has no ${where.scope ?? 'global'} row`);
    return 0;
  });
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const configCommand = {
  name: 'config',
  summary: 'Export the dynamic config registry and its typed accessors, and read, write and inspect its values',
  app: 'register' as const,
  needs: ['envFileDb', { need: 'configRegistry', as: 'registry' }],
  async run(args: string[], opts: ConfigCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(error.message);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default configCommand;
