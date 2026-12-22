import { z } from '@launchwrighthq/kernel';
import { DEFAULT_SCHEMA, SCHEMA_NAME } from './services/names.mts';

/** Rows per delete statement of `deleteInChunks` and of the soft-delete purge. */
export const DELETE_CHUNK = 1_000;
/** The time limit of a child program of `lw db`. A pg_dump through `docker run` can pull its image first. */
export const CHILD_TIMEOUT_MS = 600_000;
/** The time limit of one render of `tables.py`. The renderer reads one snapshot and prints one file. */
export const RENDER_TIMEOUT_MS = 120_000;

/** Key `db.toolTimeoutMs`, which `lw db` also reads from a config that it does not parse whole. */
export const toolTimeoutMs = z.number().int().positive().default(CHILD_TIMEOUT_MS);
/** Key `db.renderTimeoutMs`, which `lw db` and `lw contract` also read from a config that they do not parse whole. */
export const renderTimeoutMs = z.number().int().positive().default(RENDER_TIMEOUT_MS);

/** The bounds of a `pg` connection when config `db.pool` and `db.session` do not set them, in milliseconds. */
export const PG_TIMEOUT_DEFAULTS = { connectTimeoutMs: 5_000, statementTimeoutMs: 30_000, idleInTransactionTimeoutMs: 60_000 } as const;

/**
 * Config section `db`.
 * - `driver`: `pg` (default) or `pglite`.
 * - `url`: the Postgres URL. Required for `pg`.
 * - `dataDir`: the PGlite data folder. In memory when absent.
 * - `tables`: the table map, `{ <module>: { <key>: '<name>' } }`.
 * - `migrations`: the migration folder. When set, boot fails while a migration is pending.
 * - `defaultTenant`: true for a single-tenant project. Each scope then gets the default
 *   tenant, and so does a query on a `tenant: true` table outside a bound tenant.
 * - `schema`: the Postgres schema of the tables (the `search_path` of each connection). Default
 *   `public`. A generated migration names no schema, so one migration folder serves any schema.
 * - `pool`: the `pg` pool (size, idle and connect times, TCP keep-alive). `connectTimeoutMs`
 *   defaults to 5,000; the rest to the node-postgres defaults.
 * - `session`: `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout` and
 *   `application_name` of each connection. The statement and idle-in-transaction timeouts default
 *   to `PG_TIMEOUT_DEFAULTS` in TS and Python. 0 turns a timeout off.
 * - `ssl`: TLS with `verify` and an optional PEM `ca`. It replaces the TLS parameters of `url`.
 * - `adopt`: an earlier migration history that the Launchwright stream starts after, or the
 *   baseline migrations that `lw db adopt --baseline` records on an existing database.
 * - `python`: `sessionClass`, the dotted path of the sync session class of `DbProvider` (Python),
 *   `tables`, the path of the `tables.py` that `lw db tables` writes, and `checkMigrations`, the
 *   pending-migration check of the Python boot.
 * - `testing`: `batchTemplate`, one transaction per migration file in the Python test template.
 * - `softDelete`: `graceDays`, the days a soft-deleted row stays before the purge deletes it.
 * - `deleteChunk`: the rows of one delete statement of `deleteInChunks` and the soft-delete purge.
 * - `toolTimeoutMs`, `renderTimeoutMs`: the time limits of pg_dump and the importer of `lw db`,
 *   and of one render of `tables.py`.
 */
export const kitAdoptConfig = z
  .strictObject({
    from: z.literal('drizzle-kit').describe('The tool that wrote the earlier history.'),
    folder: z.string().min(1).describe('The drizzle-kit migration folder with meta/_journal.json, relative to the project folder.'),
  })
  .describe('An earlier drizzle-kit history: the Launchwright migrations start after its last migration.');
export type KitAdoptConfig = z.infer<typeof kitAdoptConfig>;

export const baselineAdoptConfig = z
  .strictObject({
    from: z.literal('baseline').describe('The first migrations of the folder make the schema of an existing database.'),
    through: z
      .string()
      .regex(/^[^/\\]+\.sql$/, 'must be a file name of the migration folder, such as 0001_baseline.sql')
      .describe('The last migration file of the baseline. The baseline is every file up to it, in name order.'),
  })
  .describe('A baseline: lw db adopt --baseline records its files as applied on a database with an equal schema.');
export type BaselineAdoptConfig = z.infer<typeof baselineAdoptConfig>;

export const adoptConfig = z.discriminatedUnion('from', [kitAdoptConfig, baselineAdoptConfig]).describe('How the Launchwright migrations take over an existing database.');
export type AdoptConfig = z.infer<typeof adoptConfig>;

export const dbPythonConfig = z
  .strictObject({
    sessionClass: z
      .string()
      .regex(/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+$/, 'must be a dotted path such as app.db.GuardedSession')
      .optional()
      .describe('The sync session class of DbProvider and of the sync_db fixture. Default sqlalchemy.orm.Session.'),
    tables: z.string().min(1).optional().describe('The tables.py that lw db tables writes, relative to the project folder.'),
    checkMigrations: z.boolean().optional().describe('DbProvider of Python fails at boot while a file of db.migrations is pending. Default false.'),
  })
  .describe('The Python side of the schema.');
export type DbPythonConfig = z.infer<typeof dbPythonConfig>;

export const dbTestingConfig = z
  .strictObject({
    batchTemplate: z
      .boolean()
      .optional()
      .describe('The Python test template applies each migration file in its own transaction, as migrate() does. Default false: one transaction.'),
  })
  .describe('The test databases of Python.');
export type DbTestingConfig = z.infer<typeof dbTestingConfig>;

export const dbSoftDeleteConfig = z
  .strictObject({
    graceDays: z.number().int().positive().default(30).describe('The days a soft-deleted row stays. The purge then deletes it, and a user restore can no longer bring it back.'),
  })
  .describe('Soft delete and erasure.');
export type DbSoftDeleteConfig = z.infer<typeof dbSoftDeleteConfig>;

export const dbConfig = z
  .strictObject({
    driver: z.enum(['pg', 'pglite']).default('pg'),
    url: z.string().min(1).optional(),
    dataDir: z.string().min(1).optional(),
    tables: z.record(z.string(), z.record(z.string(), z.string())).default({}),
    renameBy: z.enum(['name', 'identity']).default('name'),
    migrations: z.string().min(1).optional(),
    defaultTenant: z.boolean().default(false),
    schema: z.string().regex(SCHEMA_NAME, 'must be lower case letters, digits and "_", at most 63 characters').default(DEFAULT_SCHEMA),
    pool: z
      .strictObject({
        max: z.number().int().positive().optional(),
        min: z.number().int().nonnegative().optional(),
        idleTimeoutMs: z.number().int().nonnegative().optional(),
        /** A new connection, or the wait for a free one, that takes longer fails with `db.pool.timeout`. */
        connectTimeoutMs: z.number().int().positive().default(PG_TIMEOUT_DEFAULTS.connectTimeoutMs),
        keepAlive: z.boolean().optional(),
        keepAliveDelayMs: z.number().int().nonnegative().optional(),
      })
      .prefault({}),
    session: z
      .strictObject({
        /** 0 turns it off. */
        statementTimeoutMs: z.number().int().nonnegative().default(PG_TIMEOUT_DEFAULTS.statementTimeoutMs),
        lockTimeoutMs: z.number().int().nonnegative().optional(),
        /** 0 turns it off. */
        idleInTransactionTimeoutMs: z.number().int().nonnegative().default(PG_TIMEOUT_DEFAULTS.idleInTransactionTimeoutMs),
        applicationName: z
          .string()
          .regex(/^[A-Za-z0-9._:-]{1,63}$/, 'must be 1 to 63 letters, digits, ".", "_", ":" or "-"')
          .optional(),
      })
      .prefault({}),
    ssl: z.strictObject({ verify: z.boolean().default(true), ca: z.string().min(1).optional() }).optional(),
    adopt: adoptConfig.optional(),
    python: dbPythonConfig.optional(),
    testing: dbTestingConfig.optional(),
    softDelete: dbSoftDeleteConfig.prefault({}),
    deleteChunk: z.number().int().positive().default(DELETE_CHUNK),
    toolTimeoutMs,
    renderTimeoutMs,
    /** Python only: the SQL echo of the Python engines. */
    echo: z.boolean().optional(),
    /** Python only: the pool size of the Python engines. */
    pool_size: z.number().int().positive().optional(),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.driver === 'pg' && !cfg.url) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'is required when driver is "pg"' });
    }
    if (cfg.pool.min !== undefined && cfg.pool.max !== undefined && cfg.pool.min > cfg.pool.max) {
      ctx.addIssue({ code: 'custom', path: ['pool', 'min'], message: 'must not be above db.pool.max' });
    }
  });
export type DbConfig = z.infer<typeof dbConfig>;
