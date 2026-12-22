// The reads of ConfigService: the value in force from the cache, the operator list, the console
// editor descriptor, the public values and the audit history.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import { configAudit } from '../schema.mts';
import type { ConfigCache } from './cache.mts';
import { type ConfigRegistry, defaultOf } from './registry.mts';
import { type ConfigAuditRow, type ConfigField, type ConfigFieldType, type ConfigListRow, type ConfigScope, type OverrideRow, type ReadOptions, REDACTED, type ScopedConfig } from './shapes.mts';

/** True when a branch of the `anyOf` or `oneOf` of `schema` takes JSON null. */
function hasNullBranch(schema: Record<string, unknown>): boolean {
  const branches = [schema.anyOf, schema.oneOf].flatMap((list) => (Array.isArray(list) ? (list as Array<Record<string, unknown>>) : []));
  return branches.some((branch) => branch.type === 'null' || branch.const === null);
}

function typeOf(schema: Record<string, unknown>): { type: ConfigFieldType; nullable: boolean; options?: unknown[] } {
  const raw = schema.type;
  const types = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
  const nullable = types.includes('null') || hasNullBranch(schema);
  const rest = types.filter((t) => t !== 'null');
  if (Array.isArray(schema.enum)) return { type: 'enum', nullable, options: schema.enum as unknown[] };
  if (rest.length === 1) {
    const only = rest[0] as ConfigFieldType;
    if (['boolean', 'integer', 'number', 'string', 'array', 'object'].includes(only)) return { type: only, nullable };
  }
  return { type: 'json', nullable };
}

export class ConfigReader {
  constructor(
    private readonly db: Db,
    private readonly registry: ConfigRegistry,
    private readonly cache: ConfigCache,
    private readonly scopes: readonly string[],
    private readonly environment: string | undefined,
  ) {}

  get<T = unknown>(key: string, opts: ReadOptions = {}): T | undefined {
    const entry = this.registry.entry(key);
    const { row } = this.cache.resolve(entry, key, opts);
    return (row ? row.value : defaultOf(entry, key)) as T;
  }

  getOrThrow<T = unknown>(key: string, opts: ReadOptions = {}): T {
    const entry = this.registry.entry(key);
    const { row, skipped } = this.cache.resolve(entry, key, opts);
    if (skipped) {
      throw new LaunchwrightError('config.stored.invalid', `The stored ${skipped.scope} value of config key "${key}" is invalid: ${skipped.error ?? 'unknown error'}`, {
        context: { key, scope: skipped.scope, scopeId: skipped.scopeId },
      });
    }
    return (row ? row.value : defaultOf(entry, key)) as T;
  }

  invalidRow(key: string, opts: ReadOptions = {}): OverrideRow | undefined {
    return this.cache.resolve(this.registry.entry(key), key, opts).skipped;
  }

  forScope(ids: Readonly<Record<string, string | undefined>>): ScopedConfig {
    const scopeIds: Record<string, string> = {};
    for (const [scope, id] of Object.entries(ids)) {
      if (scope !== 'tenant' && scope !== 'environment' && !this.scopes.includes(scope)) {
        throw new LaunchwrightError('config.scope.invalid', `Unknown config scope "${scope}" for a read. Use tenant, environment or ${this.scopes.join(', ') || 'a scope of config.scopes'}.`, {
          context: { scope },
        });
      }
      if (scope !== 'tenant' && id !== undefined) scopeIds[scope] = id;
    }
    const read: ReadOptions = { tenantId: ids.tenant, scopeIds };
    return { read, get: <T,>(key: string) => this.get<T>(key, read), getOrThrow: <T,>(key: string) => this.getOrThrow<T>(key, read) };
  }

  /** The registry keys in registry order, each family pattern followed by its member keys with a stored row or a default of their own. */
  private keys(): string[] {
    const members = new Map<string, Set<string>>();
    const add = (family: string, key: string) => members.set(family, (members.get(family) ?? new Set<string>()).add(key));
    for (const key of this.cache.storedKeys()) {
      const entry = this.registry.entries.has(key) ? undefined : this.registry.find(key);
      if (entry?.family) add(entry.key, key);
    }
    for (const entry of this.registry.entries.values()) for (const key of Object.keys(entry.defaults ?? {})) add(entry.key, key);
    return [...this.registry.entries.keys()].flatMap((key) => [key, ...[...(members.get(key) ?? [])].sort()]);
  }

  list(opts: ReadOptions = {}): ConfigListRow[] {
    return this.keys().map((key) => {
      const entry = this.registry.entry(key);
      const { row, skipped } = this.cache.resolve(entry, key, opts);
      const overrides = entry.secret ? [] : [...(this.cache.rowsOf(key)?.values() ?? [])];
      const fallback = key === entry.key ? entry.default : defaultOf(entry, key);
      return {
        key,
        value: entry.secret ? REDACTED : row ? row.value : fallback,
        default: entry.secret ? REDACTED : fallback,
        source: row?.scope ?? 'default',
        invalid: skipped !== undefined,
        ...(skipped?.error ? { error: skipped.error } : {}),
        updatedBy: row?.updatedBy ?? null,
        updatedAt: row?.updatedAt ?? null,
        reason: row?.reason ?? null,
        overrides,
      };
    });
  }

  publicValues(opts: ReadOptions = {}): { values: Record<string, unknown>; etag: string } {
    const values: Record<string, unknown> = {};
    for (const entry of this.registry.entries.values()) {
      if (!entry.public) continue;
      const { row } = this.cache.resolve(entry, entry.key, opts);
      values[entry.key] = row ? row.value : entry.default;
    }
    return { values, etag: `"${sha256(JSON.stringify(values)).slice(0, 32)}"` };
  }

  describe(opts: ReadOptions = {}): ConfigField[] {
    const environment = opts.scopeIds?.environment ?? this.environment;
    return this.list(opts).map((row) => {
      const entry = this.registry.entry(row.key);
      return {
        key: row.key,
        module: entry.module,
        ...(entry.flag ? { type: 'flag' as const, nullable: false } : typeOf(entry.jsonSchema)),
        schema: entry.jsonSchema,
        default: row.default,
        effective: row.value,
        source: row.source,
        invalid: row.invalid,
        description: entry.summary,
        scope: entry.scope,
        scopes: [...entry.scopes],
        ...(environment !== undefined && entry.scopes.includes('environment') ? { environment } : {}),
        ...(entry.family ? { family: entry.key } : {}),
        secret: entry.secret,
        bootOnly: entry.bootOnly,
      };
    });
  }

  async history(key: string, opts: { limit?: number; scope?: ConfigScope; scopeId?: string } = {}): Promise<ConfigAuditRow[]> {
    const { secret } = this.registry.entry(key);
    const shown = (absent: boolean, value: unknown): unknown => (absent ? undefined : secret ? REDACTED : value);
    const filters: SQL[] = [eq(configAudit.key, key)];
    if (opts.scope) filters.push(eq(configAudit.scope, opts.scope));
    if (opts.scopeId !== undefined) filters.push(eq(configAudit.scopeId, opts.scopeId));
    const rows = await this.db
      .select({
        id: configAudit.id,
        key: configAudit.key,
        scope: configAudit.scope,
        scopeId: configAudit.scopeId,
        oldValue: configAudit.oldValue,
        newValue: configAudit.newValue,
        oldAbsent: sql<boolean>`${configAudit.oldValue} is null`,
        newAbsent: sql<boolean>`${configAudit.newValue} is null`,
        updatedBy: configAudit.updatedBy,
        reason: configAudit.reason,
        createdAt: configAudit.createdAt,
      })
      .from(configAudit)
      .where(and(...filters))
      .orderBy(desc(configAudit.id))
      .limit(opts.limit ?? 50);
    return rows.map((r) => ({
      id: Number(r.id),
      key: r.key,
      scope: r.scope as ConfigScope,
      scopeId: r.scopeId,
      oldValue: shown(r.oldAbsent, r.oldValue),
      newValue: shown(r.newAbsent, r.newValue),
      reset: r.newAbsent,
      updatedBy: r.updatedBy,
      reason: r.reason,
      createdAt: r.createdAt,
    }));
  }
}
