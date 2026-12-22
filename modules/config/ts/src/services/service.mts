// ConfigService: cached reads with scope precedence, validated writes with audit, refresh by
// LISTEN/NOTIFY and an interval, and subscribers per key. The class is the facade of the cache,
// the reader, the writer and the sync of this folder.
import { jsonLogger, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { ConfigCache } from './cache.mts';
import { Flags } from './flags.mts';
import { ConfigReader } from './reader.mts';
import type { ConfigRegistry } from './registry.mts';
import { scopeOrder } from './scopes.mts';
import {
  type ChangeEventWriter,
  type ConfigAuditRow,
  type ConfigField,
  type ConfigGuard,
  type ConfigListRow,
  type ConfigScope,
  type ConfigServiceOptions,
  DEFAULT_CHANNEL,
  DEFAULT_REFRESH_MS,
  type OverrideRow,
  type ReadOptions,
  type ScopedConfig,
  type WriteOptions,
} from './shapes.mts';
import { ConfigSync } from './sync.mts';
import { ConfigWriter } from './writer.mts';

export {
  type ChangeEventWriter,
  type ConfigAuditRow,
  type ConfigField,
  type ConfigFieldType,
  type ConfigGuard,
  type ConfigListRow,
  type ConfigScope,
  type ConfigServiceOptions,
  type ConfigSource,
  type ConfigWriteChange,
  DEFAULT_CHANNEL,
  DEFAULT_REFRESH_MS,
  NO_ROW,
  type OverrideRow,
  type ReadOptions,
  REDACTED,
  SCOPES,
  type ScopedConfig,
  type WriteOptions,
} from './shapes.mts';

/** Throws `config.scope.unknown` when a key takes a scope that is not built in and that `scopes` does not name. */
function checkKeyScopes(registry: ConfigRegistry, scopes: readonly string[]): void {
  for (const entry of registry.entries.values()) {
    const unknown = entry.scopes.find((s) => s !== 'tenant' && s !== 'environment' && !scopes.includes(s));
    if (unknown !== undefined) {
      throw new LaunchwrightError('config.scope.unknown', `Config key "${entry.key}" takes the scope "${unknown}", which config.scopes does not name.`, {
        context: { key: entry.key, scope: unknown },
      });
    }
  }
}

/**
 * The dynamic config of one process. Reads come from an in-process cache. `start()` loads every
 * override row, then a LISTEN on `lw_config` and an interval keep the cache fresh.
 *
 * - An invalid stored row caches its error and logs `config.stored.invalid` once per key and
 *   value. `get` reads as if the row did not exist, and `getOrThrow` throws when the row would win.
 * - A key with `merge` reads the least or the greatest valid value of the rows that apply.
 * - A `secret` key always has its default. `set` and `reset` refuse it.
 * - A `bootOnly` key keeps the rows of the first load. A write is stored and takes effect after a restart.
 */
export class ConfigService {
  readonly registry: ConfigRegistry;
  readonly machineId: string;
  /** The environment of this process: the default scope id of the `environment` rows. */
  readonly environment: string | undefined;
  /** The custom scopes, in read order. */
  readonly scopes: readonly string[];
  /** Every scope that a read tries, first one first. */
  readonly precedence: readonly string[];
  /** The feature flags of this service: `flags.enabled(key, actor)`. */
  readonly flags: Flags;
  private readonly cache: ConfigCache;
  private readonly reader: ConfigReader;
  private readonly writer: ConfigWriter;
  private readonly sync: ConfigSync;

  constructor(opts: ConfigServiceOptions) {
    const { db, registry, machineId, environment } = opts;
    const log = opts.log ?? jsonLogger();
    const clock = opts.clock ?? systemClock;
    const channel = opts.channel ?? DEFAULT_CHANNEL;
    const order = scopeOrder(opts.scopes, opts.precedence);
    const scopes = order.custom;
    this.registry = registry;
    this.machineId = machineId;
    this.environment = environment;
    this.scopes = scopes;
    this.precedence = order.order;
    this.flags = new Flags(this);
    checkKeyScopes(registry, scopes);
    this.cache = new ConfigCache(registry, log, { machineId, environment }, this.precedence);
    this.reader = new ConfigReader(db, registry, this.cache, scopes, environment);
    this.writer = new ConfigWriter({ db, registry, machineId, environment, scopes, channel, clock, cache: this.cache }, opts.changeEvents);
    this.sync = new ConfigSync({ db, registry, machineId, scopes, log, clock, cache: this.cache, refreshMs: opts.refreshMs ?? DEFAULT_REFRESH_MS, channel, listen: opts.listen });
  }

  /** Sets (or with undefined removes) the writer of the `config.changed` events. */
  useChangeEvents(writer: ChangeEventWriter | undefined): void {
    this.writer.useChangeEvents(writer);
  }

  /**
   * Adds a check of every `set` and `reset` of a key that starts with `prefix`, for example `gpu.`.
   * It runs in the transaction of the change and throws a `LaunchwrightError` to refuse it: no
   * row, no audit row and no event stay. The error keeps its code and message, and its context gets
   * `key` and `guard` (the prefix). The writes under one prefix run one at a time, also on two
   * replicas, so the check reads the committed values of the other keys through `tx`. A `reset` of
   * a scope with no row changes nothing, so it runs no check. The Python writes and `lw config`
   * run no guard.
   */
  guard(prefix: string, check: ConfigGuard): void {
    this.writer.guard(prefix, check);
  }

  /** Loads every row, then starts the LISTEN and the interval. Throws `config.load` when the tables cannot be read. */
  start(): Promise<void> {
    return this.sync.start();
  }

  /** Stops the interval and closes the LISTEN. */
  stop(): Promise<void> {
    return this.sync.stop();
  }

  /**
   * The value in force: the first valid row in `precedence` order (the least or the greatest valid
   * value for a `merge` key), else the default of the member key, else the default. An invalid
   * row reads as if it did not exist.
   */
  get<T = unknown>(key: string, opts: ReadOptions = {}): T | undefined {
    return this.reader.get<T>(key, opts);
  }

  /** Like `get`, but an invalid row that would win throws `config.stored.invalid`. */
  getOrThrow<T = unknown>(key: string, opts: ReadOptions = {}): T {
    return this.reader.getOrThrow<T>(key, opts);
  }

  /** The invalid row that a read of `key` skips where it would win, or undefined. */
  invalidRow(key: string, opts: ReadOptions = {}): OverrideRow | undefined {
    return this.reader.invalidRow(key, opts);
  }

  /**
   * The reads of one set of scope ids: `forScope({ account: 'a1', group: 'g1', tenant: 't1' })`.
   * `tenant` gives the tenant id, `environment` the name of another environment, every other name a
   * custom scope id. Throws `config.scope.invalid` for a name that is none of them.
   */
  forScope(ids: Readonly<Record<string, string | undefined>>): ScopedConfig {
    return this.reader.forScope(ids);
  }

  /**
   * Validates `value`, upserts the row, appends an audit row and writes the `config.changed` event
   * (when a writer is set) in one transaction, then sends NOTIFY. `actor` and `reason` are required. Throws `config.secret` for a secret key,
   * `config.value.invalid` for a value that fails the schema, and `config.scope.*` for a bad scope.
   */
  set(key: string, value: unknown, actor: string, reason: string, opts: WriteOptions = {}): Promise<void> {
    return this.writer.set(key, value, actor, reason, opts);
  }

  /**
   * Deletes the row of one scope and appends an audit row. False when the scope had no row. With
   * `expected`, a row that holds another value throws `config.conflict` and deletes nothing.
   */
  reset(key: string, actor: string, reason: string, opts: WriteOptions = {}): Promise<boolean> {
    return this.writer.reset(key, actor, reason, opts);
  }

  /** Reads every row again. Notifies the subscribers of the changed keys and returns them. One load runs at a time. */
  refresh(): Promise<string[]> {
    return this.sync.refresh();
  }

  /** Calls `fn` with the changed keys after a write or a refresh changes one of `keys`. Returns the unsubscribe function. */
  subscribe(keys: readonly string[] | '*', fn: (changed: string[]) => void): () => void {
    return this.cache.subscribe(keys, fn);
  }

  /**
   * Every registry key with its value in force, its default and its rows. A family gives its
   * pattern (always the default) and each member key with a stored row or a default of its own.
   * Secret values show as `[secret]`.
   */
  list(opts: ReadOptions = {}): ConfigListRow[] {
    return this.reader.list(opts);
  }

  /**
   * The value in force of each `public: true` key, by key, and its ETag: a quoted sha256 prefix of
   * the JSON. The ETag changes when a public value changes. A key whose winning row is invalid
   * gives its default, so the route never serves an invalid value.
   */
  publicValues(opts: ReadOptions = {}): { values: Record<string, unknown>; etag: string } {
    return this.reader.publicValues(opts);
  }

  /** The console editor descriptor: per key the type, schema, default, value in force, its source and the description. */
  describe(opts: ReadOptions = {}): ConfigField[] {
    return this.reader.describe(opts);
  }

  /** The audit rows of `key`, newest first. Filter by scope and scope id. A secret key shows `[secret]` for each value. */
  history(key: string, opts: { limit?: number; scope?: ConfigScope; scopeId?: string } = {}): Promise<ConfigAuditRow[]> {
    return this.reader.history(key, opts);
  }
}
