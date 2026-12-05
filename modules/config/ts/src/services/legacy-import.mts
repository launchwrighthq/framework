// `lw config import`: move the rows of a legacy `dynamic_config` table (one row per key, the value
// as JSON text) and of its audit table into `config_overrides` and `config_audit`, with actor,
// reason and time. Without `append`, it writes nothing when `config_audit` already holds a row.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { count, sql } from 'drizzle-orm';
import { configAudit, configOverrides } from '../schema.mts';
import { type ConfigRegistry, entryTakes, zodMessage } from './registry.mts';
import { REDACTED } from './service.mts';

/** The columns that the import reads. `--column-map` gives the legacy name of each one. */
export const LEGACY_COLUMNS = ['key', 'value', 'old_value', 'new_value', 'updated_by', 'updated_at', 'created_at', 'reason'] as const;
export type LegacyColumn = (typeof LEGACY_COLUMNS)[number];

/** The reason of an override whose legacy value is text that is not JSON: the import keeps it as a JSON string. */
export const IMPORT_TEXT_REASON = 'import.text';

/** The names that the import tries for a column that the map does not name, first one first. */
const ALTERNATES: Record<LegacyColumn, readonly string[]> = {
  key: ['key'],
  value: ['value'],
  old_value: ['old_value'],
  new_value: ['new_value', 'value'],
  updated_by: ['updated_by', 'changed_by'],
  updated_at: ['updated_at', 'at'],
  created_at: ['created_at', 'at'],
  reason: ['reason'],
};

export interface LegacyImportOptions {
  /** The legacy table with one row per key: `key`, `value` (JSON text), `updated_by`, `updated_at` and an optional `reason`. */
  table: string;
  /**
   * The legacy audit table: `key`, `old_value` and `new_value` (or `value`), `reason`,
   * `updated_by` (or `changed_by`), `created_at` (or `at`). Null: each imported value gets one
   * audit row with the reason of its legacy row, else `imported from <table>`.
   */
  auditTable: string | null;
  /** Count and check only. */
  dryRun?: boolean;
  /** The legacy name of each column that has another name, for example `{ updated_by: 'set_by' }`. It applies to both tables. */
  columns?: Partial<Record<LegacyColumn, string>>;
  /** The unit of a time held as a number: `s` (epoch seconds) or `ms` (default). */
  epochUnit?: 's' | 'ms';
  /**
   * The legacy column that holds the scope of a row, in both tables: `global`, empty or null for
   * a global row, else `<scope>:<id>`, for example `account:a1`.
   */
  scopeColumn?: string;
  /** The new key of each old key, for example `{ 'legacy.MAX_UPLOADS': 'quota.max_uploads' }`. It applies to both tables. */
  renames?: Readonly<Record<string, string>>;
  /** Add to a `config_audit` that holds rows. Without it, such a table throws `config.import.not_empty`. */
  append?: boolean;
}

/** One override row that the import writes (or would write). */
export interface ImportedRow {
  key: string;
  scope: string;
  scopeId: string;
  /** True when the legacy value was text that is not JSON, kept as a JSON string with the reason `import.text`. */
  text: boolean;
}

export interface LegacyImportReport {
  /** The audit rows written (or that would be). */
  history: number;
  /** The keys whose value became an override row, one per row. */
  current: string[];
  /** The override rows, with the scope of each. */
  imported: ImportedRow[];
  /** The legacy rows that stay in history only, with the reason. */
  skipped: Array<{ key: string; why: string }>;
}

const NAME = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const SCOPED = /^([a-z][a-z0-9_]*):(.+)$/;

function tableSql(name: string) {
  if (!NAME.test(name)) throw new LaunchwrightError('config.import.table', `${name} is not a lower-case SQL table name`);
  return sql.join(name.split('.').map((p) => sql.identifier(p)), sql.raw('.'));
}

/** A legacy JSON text as a value. Text that is not JSON stays a string, and `text` is true. */
function parsed(raw: unknown): { value: unknown; text: boolean } {
  if (raw === null || raw === undefined) return { value: undefined, text: false };
  const textValue = String(raw);
  try {
    return { value: JSON.parse(textValue) as unknown, text: false };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { value: textValue, text: true };
  }
}

const jsonb = (value: unknown) => (value === undefined ? null : sql`${JSON.stringify(value)}::jsonb`);

/** Reads the columns of one legacy row by their import names. */
type Read = (row: Record<string, unknown>, column: LegacyColumn) => unknown;

function reader(columns: Partial<Record<LegacyColumn, string>>): Read {
  return (row, column) => {
    const mapped = columns[column];
    for (const name of mapped === undefined ? ALTERNATES[column] : [mapped]) if (name in row && row[name] !== null) return row[name];
    return undefined;
  };
}

/** A time of a legacy row. A number, or a text that holds one, counts `unit` since the epoch. */
function timeOf(value: unknown, unit: 's' | 'ms'): Date | undefined {
  if (value instanceof Date) return value;
  const epoch = typeof value === 'number' || (typeof value === 'string' && NUMBER.test(value)) ? Number(value) * (unit === 's' ? 1000 : 1) : undefined;
  if (epoch === undefined && typeof value !== 'string') return undefined;
  const d = new Date(epoch ?? (value as string));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** The scope of a legacy row from its scope column, or undefined for a value that is not `global` or `<scope>:<id>`. */
function scopeOf(row: Record<string, unknown>, column: string | undefined): { scope: string; scopeId: string } | undefined {
  const raw = column === undefined ? undefined : row[column];
  if (raw === undefined || raw === null || raw === '' || raw === 'global') return { scope: 'global', scopeId: '' };
  const found = SCOPED.exec(String(raw));
  return found && found[1] !== 'global' ? { scope: found[1] as string, scopeId: found[2] as string } : undefined;
}

async function rowsOf(db: Db, table: string): Promise<Array<Record<string, unknown>>> {
  try {
    return ((await db.execute(sql`select * from ${tableSql(table)}`)) as unknown as { rows: Array<Record<string, unknown>> }).rows;
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('config.import.read', `cannot read the legacy table ${table}`, { cause, context: { table } });
  }
}

/** A legacy audit value as JSON, or `[secret]` for a value of a secret key. Null stays absent. */
function shown(registry: ConfigRegistry, key: string, text: unknown): unknown {
  const value = parsed(text).value;
  return value !== undefined && registry.find(key)?.secret === true ? REDACTED : value;
}

/** Why a legacy row stays in history only, or undefined when its value becomes an override. */
function skipReason(registry: ConfigRegistry, key: string, value: unknown, scope: { scope: string } | undefined, raw: unknown): string | undefined {
  const entry = registry.find(key);
  if (!entry) return 'the registry has no such key';
  if (entry.family && entry.key === key) return 'the key is a family pattern';
  if (entry.secret) return 'the key is secret';
  if (!scope) return `the scope "${String(raw)}" is not global or <scope>:<id>`;
  if (!entryTakes(entry, scope.scope)) return `the key takes no ${scope.scope} row`;
  const check = entry.schema.safeParse(value);
  return check.success ? undefined : `the value fails the schema: ${zodMessage(check.error)}`;
}

interface Override {
  key: string;
  scope: string;
  scopeId: string;
  value: unknown;
  updatedBy: string;
  updatedAt: Date | undefined;
  reason: string;
}

interface AuditRow {
  key: string;
  scope: string;
  scopeId: string;
  oldValue: unknown;
  newValue: unknown;
  updatedBy: string;
  reason: string;
  createdAt: Date | undefined;
}

/**
 * Imports the legacy rows in one transaction. The audit rows keep their actor, reason, time and
 * scope, oldest first. `renames` gives each old key its new key first. Each current row becomes
 * the override of its key and scope when the registry (the TS keys and the Python keys of the
 * config document) has the key or its family, the key is not secret and takes the scope, and the
 * value passes the schema. Text that is not JSON counts as a JSON string, and its override gets
 * the reason `import.text`. Another override keeps the reason of its legacy row, else
 * `imported from <table>`. Every other row stays in history only and is named in `skipped`. The
 * history of a secret key keeps `[secret]` in place of each value. Without `append`, it throws
 * `config.import.not_empty` when `config_audit` holds a row, so a second run writes nothing.
 */
export async function importLegacyConfig(db: Db, registry: ConfigRegistry, opts: LegacyImportOptions): Promise<LegacyImportReport> {
  const read = reader(opts.columns ?? {});
  const keyOf = (row: Record<string, unknown>): string => {
    const old = String(read(row, 'key'));
    return opts.renames?.[old] ?? old;
  };
  const unit = opts.epochUnit ?? 'ms';
  const legacy = await rowsOf(db, opts.table);
  const history = opts.auditTable === null ? [] : await rowsOf(db, opts.auditTable);
  const report: LegacyImportReport = { history: 0, current: [], imported: [], skipped: [] };
  const fallbackReason = `imported from ${opts.table}`;
  const overrides: Override[] = [];
  for (const row of legacy) {
    const key = keyOf(row);
    const value = parsed(read(row, 'value'));
    const where = scopeOf(row, opts.scopeColumn);
    const why = skipReason(registry, key, value.value, where, opts.scopeColumn === undefined ? undefined : row[opts.scopeColumn]);
    if (why !== undefined || !where) {
      report.skipped.push({ key, why: why ?? 'the scope is invalid' });
      continue;
    }
    overrides.push({
      key,
      ...where,
      value: value.value,
      updatedBy: String(read(row, 'updated_by') ?? 'legacy'),
      updatedAt: timeOf(read(row, 'updated_at'), unit),
      reason: value.text ? IMPORT_TEXT_REASON : String(read(row, 'reason') ?? fallbackReason),
    });
    report.current.push(key);
    report.imported.push({ key, ...where, text: value.text });
  }
  const audit: AuditRow[] =
    opts.auditTable === null
      ? overrides.map((o) => ({ key: o.key, scope: o.scope, scopeId: o.scopeId, oldValue: undefined, newValue: o.value, updatedBy: o.updatedBy, reason: o.reason, createdAt: o.updatedAt }))
      : history
          .map((row) => {
            const key = keyOf(row);
            return {
              key,
              ...(scopeOf(row, opts.scopeColumn) ?? { scope: 'global', scopeId: '' }),
              oldValue: shown(registry, key, read(row, 'old_value')),
              newValue: shown(registry, key, read(row, 'new_value')),
              updatedBy: String(read(row, 'updated_by') ?? 'legacy'),
              reason: String(read(row, 'reason') ?? fallbackReason),
              createdAt: timeOf(read(row, 'created_at'), unit),
            };
          })
          .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  report.history = audit.length;
  if (opts.dryRun) return report;

  await db.transaction(async (tx) => {
    const [held] = await tx.select({ n: count() }).from(configAudit);
    if ((held?.n ?? 0) > 0 && opts.append !== true) {
      throw new LaunchwrightError('config.import.not_empty', 'config_audit holds rows already, so lw config import writes nothing. Import into an empty config_audit, or pass --append.');
    }
    for (const a of audit) {
      await tx.insert(configAudit).values({
        key: a.key,
        scope: a.scope,
        scopeId: a.scopeId,
        oldValue: jsonb(a.oldValue),
        newValue: jsonb(a.newValue),
        updatedBy: a.updatedBy,
        reason: a.reason,
        ...(a.createdAt ? { createdAt: a.createdAt } : {}),
      });
    }
    for (const o of overrides) {
      const values = { key: o.key, scope: o.scope, scopeId: o.scopeId, value: jsonb(o.value), updatedBy: o.updatedBy, reason: o.reason, ...(o.updatedAt ? { updatedAt: o.updatedAt } : {}) };
      await tx
        .insert(configOverrides)
        .values(values)
        .onConflictDoUpdate({ target: [configOverrides.key, configOverrides.scope, configOverrides.scopeId], set: { value: values.value, updatedBy: o.updatedBy, reason: o.reason } });
    }
  });
  return report;
}
