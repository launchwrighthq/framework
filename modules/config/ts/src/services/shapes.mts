// The public shapes and constants of ConfigService. `service.mts` exports them with the class.
import type { Db } from '@launchwrighthq/db';
import type { Clock, Logger } from '@launchwrighthq/kernel';
import type { ConfigChangedPayload } from '../events.mts';
import type { Listen } from './listener.mts';
import type { ConfigRegistry, KeyScope } from './registry.mts';
import { BUILTIN_SCOPES, type BuiltinScope, type ScopeIds } from './scopes.mts';

/**
 * Where an override row applies: a built-in scope or a custom scope of the `config` section.
 * The default precedence is machine, each custom scope, tenant, environment, global, then the default.
 */
export type ConfigScope = BuiltinScope | (string & {});

/** Where the value in force comes from. */
export type ConfigSource = 'default' | ConfigScope;

/** The built-in scopes. */
export const SCOPES: readonly BuiltinScope[] = BUILTIN_SCOPES;

/** What `list` and `describe` show in place of a secret value. */
export const REDACTED = '[secret]';

/** The default refresh interval: 30 s. */
export const DEFAULT_REFRESH_MS = 30_000;

/** The default NOTIFY channel. */
export const DEFAULT_CHANNEL = 'lw_config';

export interface ReadOptions {
  /** The tenant of the read. A tenant row applies only to a key with scope `tenant`. */
  tenantId?: string | undefined;
  /**
   * The id of each custom scope of the read, for example `{ account: 'a1' }`. A row applies only to
   * a key that takes its scope. `environment` defaults to the environment of the service.
   */
  scopeIds?: ScopeIds | undefined;
}

/** The reads of one set of scope ids, from `forScope`. */
export interface ScopedConfig {
  readonly read: ReadOptions;
  get<T = unknown>(key: string): T | undefined;
  getOrThrow<T = unknown>(key: string): T;
}

export interface WriteOptions {
  /** Default `global`. */
  scope?: ConfigScope | undefined;
  /** The tenant id for `tenant`, the id of a custom scope. For `machine`, default this machine. For `environment`, default the environment of the service. Not used for `global`. */
  scopeId?: string | undefined;
  /**
   * Runs in the transaction of the change, after the row and the audit row, for example to write
   * the product's own audit row. A throw rolls the change back.
   */
  onWrite?: ((tx: Db, change: ConfigWriteChange) => Promise<void>) | undefined;
  /**
   * The value that the row of the scope must hold, or `NO_ROW`. Another row throws
   * `config.conflict` and writes nothing. Postgres compares the JSON values, so `1` equals `1.0`.
   */
  expected?: unknown;
  /** The transaction of the caller. The change, its audit row and its NOTIFY then commit with it. */
  tx?: Db | undefined;
}

/** The `expected` of a `set` that needs the scope to have no row yet. */
export const NO_ROW: unique symbol = Symbol('config.no_row');

/** One accepted change, as `onWrite` gets it. */
export interface ConfigWriteChange {
  key: string;
  scope: ConfigScope;
  scopeId: string;
  /** Undefined when the scope had no row before. */
  oldValue: unknown;
  /** Undefined after a reset. */
  newValue: unknown;
  reset: boolean;
  actor: string;
  reason: string;
}

/**
 * Judges a change that a JSON Schema cannot judge, such as a value that depends on another key. It
 * runs in the transaction of the change, after the override row and the audit row, so a read
 * through `tx` holds the change. A throw rolls the change back.
 */
export type ConfigGuard = (change: ConfigWriteChange, opts: { tx: Db }) => Promise<void>;

/** One stored override, as the cache holds it. An invalid row keeps its error. */
export interface OverrideRow {
  scope: ConfigScope;
  scopeId: string;
  /** The parsed value. Undefined when `invalid`. */
  value: unknown;
  invalid: boolean;
  error?: string;
  /** The stored JSON value of an invalid row. */
  stored?: unknown;
  updatedBy: string;
  updatedAt: Date;
  reason: string;
}

/** One key as `list()` shows it to an operator. */
export interface ConfigListRow {
  key: string;
  /** The value in force for this machine (and the tenant of the read). */
  value: unknown;
  default: unknown;
  source: ConfigSource;
  /** True when the read skips an invalid row that would win. `error` gives its reason. */
  invalid: boolean;
  error?: string;
  updatedBy: string | null;
  updatedAt: Date | null;
  reason: string | null;
  /** Every stored row of the key that this process loaded. */
  overrides: OverrideRow[];
}

/** The type of a field in the console form. */
export type ConfigFieldType = 'boolean' | 'integer' | 'number' | 'string' | 'enum' | 'array' | 'object' | 'json' | 'flag';

/** One key as the console editor needs it to build a form field. */
export interface ConfigField {
  key: string;
  module: string;
  type: ConfigFieldType;
  /** True when the value can be JSON null. */
  nullable: boolean;
  /** The allowed values of an `enum` field. */
  options?: unknown[];
  /** The JSON Schema of the value. */
  schema: Record<string, unknown>;
  default: unknown;
  effective: unknown;
  source: ConfigSource;
  invalid: boolean;
  description: string;
  scope: KeyScope;
  /** The scopes besides `global` and `machine` that take a row of the key. */
  scopes: string[];
  /** The environment of the read, for a key that takes scope `environment`. */
  environment?: string;
  /** The family pattern, for a family field (`key` is the pattern) and for each member key with a stored row. */
  family?: string;
  secret: boolean;
  bootOnly: boolean;
}

/** One accepted change, newest first from `history()`. */
export interface ConfigAuditRow {
  id: number;
  key: string;
  scope: ConfigScope;
  scopeId: string;
  /** Undefined when the scope had no row before. */
  oldValue: unknown;
  /** Undefined after a reset. */
  newValue: unknown;
  reset: boolean;
  updatedBy: string;
  reason: string;
  createdAt: Date;
}

export interface ConfigServiceOptions {
  db: Db;
  registry: ConfigRegistry;
  /** The id of this machine. A machine row applies when its scope id is this id. */
  machineId: string;
  /** The environment of this process, for example `production`: the default scope id of the `environment` rows. */
  environment?: string | undefined;
  log?: Logger;
  /** The refresh interval. 0 turns the interval off. Default 30 s. */
  refreshMs?: number;
  /** The NOTIFY channel. Default `lw_config`. */
  channel?: string;
  /** Opens a LISTEN. Leave it out for PGlite: the interval refresh then does all the work. */
  listen?: Listen | undefined;
  /** Writes the `config.changed` event of each `set` and `reset` in its transaction. */
  changeEvents?: ChangeEventWriter | undefined;
  /** The clock of the refresh interval and of the write time. Default: the system clock. */
  clock?: Clock;
  /** The custom scopes, for example `['account', 'group']`. */
  scopes?: readonly string[] | undefined;
  /** The read order of the scopes, first one first. See `scopeOrder`. */
  precedence?: readonly string[] | undefined;
}

/**
 * Writes one `config.changed` event in `tx`, the transaction of the change. The provider sets it
 * to the queue outbox when the `queue` module is installed. A throw rolls the change back.
 */
export type ChangeEventWriter = (tx: Db, event: ConfigChangedPayload) => Promise<unknown>;
