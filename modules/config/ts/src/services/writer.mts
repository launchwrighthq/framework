// The writes of ConfigService: a validated upsert or delete of one override row, with the audit
// row, the `config.changed` event and the NOTIFY in one transaction.
import { type Db, withTx } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import { configAudit, configOverrides } from '../schema.mts';
import type { ConfigCache } from './cache.mts';
import { type ConfigEntry, type ConfigRegistry, entryTakes, zodMessage } from './registry.mts';
import { slot } from './scopes.mts';
import { type ChangeEventWriter, type ConfigGuard, type ConfigScope, type ConfigWriteChange, NO_ROW, SCOPES, type WriteOptions } from './shapes.mts';

const jsonb = (json: string): SQL => sql`${json}::jsonb`;

/** The JSON text of `expected`, `NO_ROW` itself, or undefined for a write with no compare. */
function expectedJson(key: string, expected: unknown): string | typeof NO_ROW | undefined {
  if (expected === undefined || expected === NO_ROW) return expected;
  const json = JSON.stringify(expected) as string | undefined;
  if (json === undefined) throw new LaunchwrightError('config.value.invalid', `The expected value of config key "${key}" is not JSON.`, { context: { key } });
  return json;
}

/** Throws `config.conflict` when the locked row is not the one that the write expects. */
function checkExpected(key: string, scope: string, scopeId: string, expected: string | typeof NO_ROW, row: { same: boolean } | undefined): void {
  const held = expected === NO_ROW ? row === undefined : row?.same === true;
  if (held) return;
  throw new LaunchwrightError('config.conflict', `Config key "${key}" changed: its ${scope} row does not hold the expected value. Read it again and retry.`, {
    context: { key, scope, scopeId },
  });
}

/** What a writer needs: the store, the registry, this machine, the scopes and the cache. */
export interface ConfigWriterDeps {
  db: Db;
  registry: ConfigRegistry;
  machineId: string;
  environment: string | undefined;
  scopes: readonly string[];
  channel: string;
  clock: Clock;
  cache: ConfigCache;
}

interface Guard {
  prefix: string;
  check: ConfigGuard;
}

export class ConfigWriter {
  private readonly guards: Guard[] = [];

  constructor(
    private readonly deps: ConfigWriterDeps,
    private changeEvents: ChangeEventWriter | undefined,
  ) {}

  useChangeEvents(writer: ChangeEventWriter | undefined): void {
    this.changeEvents = writer;
  }

  guard(prefix: string, check: ConfigGuard): void {
    this.guards.push({ prefix, check });
  }

  async set(key: string, value: unknown, actor: string, reason: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').set(key, value, actor, reason, { ...opts, tx: undefined });
    const entry = this.writable(key, actor, reason);
    const { scope, scopeId } = this.target(entry, key, opts);
    const json = JSON.stringify(value) as string | undefined;
    if (json === undefined) {
      throw new LaunchwrightError('config.value.invalid', `The value of config key "${key}" is not JSON.`, { context: { key } });
    }
    const parsed = entry.schema.safeParse(JSON.parse(json));
    if (!parsed.success) {
      throw new LaunchwrightError('config.value.invalid', `Invalid value for config key "${key}": ${zodMessage(parsed.error)}`, {
        cause: parsed.error,
        context: { key },
      });
    }
    const expected = expectedJson(key, opts.expected);
    const updatedAt = await this.deps.db.transaction(async (tx) => {
      await this.lockGuards(tx, key);
      const old = await this.lockRow(tx, key, scope, scopeId, expected);
      if (expected !== undefined) checkExpected(key, scope, scopeId, expected, old);
      const written = await tx
        .insert(configOverrides)
        .values({ key, scope, scopeId, value: jsonb(json), updatedBy: actor, reason })
        .onConflictDoUpdate({
          target: [configOverrides.key, configOverrides.scope, configOverrides.scopeId],
          set: { value: jsonb(json), updatedBy: actor, reason, updatedAt: sql`now()` },
        })
        .returning({ updatedAt: configOverrides.updatedAt });
      await tx.insert(configAudit).values({
        key,
        scope,
        scopeId,
        oldValue: old ? jsonb(JSON.stringify(old.value)) : null,
        newValue: jsonb(json),
        updatedBy: actor,
        reason,
      });
      const change: ConfigWriteChange = { key, scope, scopeId, oldValue: old?.value, newValue: JSON.parse(json) as unknown, reset: false, actor, reason };
      await this.runGuards(tx, change);
      await opts.onWrite?.(tx, change);
      await this.changeEvents?.(tx, { key, scope, scopeId, reset: false, value: JSON.parse(json) as unknown, flag: entry.flag, actor, reason });
      await this.notifyChannel(tx, key);
      return written[0]?.updatedAt ?? this.deps.clock.date();
    });
    if (entry.bootOnly) return;
    this.deps.cache.apply(key, { scope, scopeId, value: parsed.data, invalid: false, updatedBy: actor, updatedAt, reason });
  }

  async reset(key: string, actor: string, reason: string, opts: WriteOptions = {}): Promise<boolean> {
    if (opts.tx) return withTx(this, opts.tx, 'deps.db').reset(key, actor, reason, { ...opts, tx: undefined });
    const entry = this.writable(key, actor, reason);
    const { scope, scopeId } = this.target(entry, key, opts);
    const expected = expectedJson(key, opts.expected);
    const existed = await this.deps.db.transaction(async (tx) => {
      await this.lockGuards(tx, key);
      if (expected !== undefined) checkExpected(key, scope, scopeId, expected, await this.lockRow(tx, key, scope, scopeId, expected));
      const deleted = await tx.delete(configOverrides).where(this.rowWhere(key, scope, scopeId)).returning({ value: configOverrides.value });
      const old = deleted[0];
      if (!old) return false;
      await tx.insert(configAudit).values({ key, scope, scopeId, oldValue: jsonb(JSON.stringify(old.value)), newValue: null, updatedBy: actor, reason });
      const change: ConfigWriteChange = { key, scope, scopeId, oldValue: old.value, newValue: undefined, reset: true, actor, reason };
      await this.runGuards(tx, change);
      await opts.onWrite?.(tx, change);
      await this.changeEvents?.(tx, { key, scope, scopeId, reset: true, flag: entry.flag, actor, reason });
      await this.notifyChannel(tx, key);
      return true;
    });
    if (existed && !entry.bootOnly) this.deps.cache.apply(key, undefined, slot(scope, scopeId));
    return existed;
  }

  private guardsOf(key: string): Guard[] {
    return this.guards.filter((guard) => key.startsWith(guard.prefix));
  }

  /** Holds one lock per guarded prefix of `key` until the commit, in one order, so a guard sees every committed write under its prefix. */
  private async lockGuards(tx: Db, key: string): Promise<void> {
    const prefixes = [...new Set(this.guardsOf(key).map((guard) => guard.prefix))].sort();
    for (const prefix of prefixes) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`config.guard:${prefix}`}))`);
  }

  private async runGuards(tx: Db, change: ConfigWriteChange): Promise<void> {
    const { key } = change;
    for (const { prefix, check } of this.guardsOf(key)) {
      try {
        await check(change, { tx });
      } catch (cause) {
        if (!(cause instanceof LaunchwrightError)) throw cause;
        throw new LaunchwrightError(cause.code, cause.message, { cause, context: { ...cause.context, key, guard: prefix } });
      }
    }
  }

  private writable(key: string, actor: string, reason: string): ConfigEntry {
    const entry = this.deps.registry.entry(key);
    if (entry.secret) {
      throw new LaunchwrightError('config.secret', `Config key "${key}" is secret. It is never overridable.`, { context: { key } });
    }
    if (entry.family && key === entry.key) {
      throw new LaunchwrightError('config.family.key', `Config key "${key}" is a family. Write a member key, for example with familyKey().`, { context: { key } });
    }
    if (actor.trim() === '') throw new LaunchwrightError('config.actor.missing', `A change of config key "${key}" needs an actor.`, { context: { key } });
    if (reason.trim() === '') throw new LaunchwrightError('config.reason.missing', `A change of config key "${key}" needs a reason.`, { context: { key } });
    return entry;
  }

  private target(entry: ConfigEntry, key: string, opts: WriteOptions): { scope: ConfigScope; scopeId: string } {
    const scope = opts.scope ?? 'global';
    if (scope === 'global') {
      if (opts.scopeId) throw new LaunchwrightError('config.scope.invalid', `A global row of config key "${key}" takes no scope id.`, { context: { key } });
      return { scope, scopeId: '' };
    }
    if (scope === 'machine') return { scope, scopeId: opts.scopeId || this.deps.machineId };
    if (scope !== 'tenant' && scope !== 'environment' && !this.deps.scopes.includes(scope)) {
      throw new LaunchwrightError('config.scope.invalid', `Unknown config scope "${String(scope)}". Use ${[...SCOPES, ...this.deps.scopes].join(', ')}.`, { context: { key } });
    }
    if (!entryTakes(entry, scope)) {
      const message = scope === 'tenant' ? `Config key "${key}" has scope "global". A tenant cannot override it.` : `Config key "${key}" takes no ${scope} row.`;
      throw new LaunchwrightError('config.scope.denied', message, { context: { key, scope } });
    }
    const scopeId = opts.scopeId || (scope === 'environment' ? this.deps.environment : undefined);
    if (!scopeId) throw new LaunchwrightError('config.scope.invalid', `A ${scope} row of config key "${key}" needs the ${scope} id.`, { context: { key } });
    return { scope, scopeId };
  }

  /** Locks the row of one scope. `same` is true when it holds `expected`. Undefined for no row. */
  private async lockRow(tx: Db, key: string, scope: ConfigScope, scopeId: string, expected: string | typeof NO_ROW | undefined): Promise<{ value: unknown; same: boolean } | undefined> {
    const rows = await tx
      .select({ value: configOverrides.value, same: sql<boolean>`${configOverrides.value} = ${typeof expected === 'string' ? expected : 'null'}::jsonb` })
      .from(configOverrides)
      .where(this.rowWhere(key, scope, scopeId))
      .for('update');
    return rows[0];
  }

  private rowWhere(key: string, scope: ConfigScope, scopeId: string): SQL | undefined {
    return and(eq(configOverrides.key, key), eq(configOverrides.scope, scope), eq(configOverrides.scopeId, scopeId));
  }

  private async notifyChannel(tx: Db, key: string): Promise<void> {
    await tx.execute(sql`select pg_notify(${this.deps.channel}, ${key})`);
  }
}
