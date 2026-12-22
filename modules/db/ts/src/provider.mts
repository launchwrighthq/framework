import { sql } from 'drizzle-orm';
import { type App, BootError, CONFIG, LaunchwrightError, LOGGER, messageOf, provider } from '@launchwrighthq/kernel';
import { type DbConfig, dbConfig } from './config.mts';
import { type Db, openDb } from './services/client.mts';
import { pendingMigrations } from './services/migrate.mts';
import { checkDefaultNames, checkTableMap } from './services/names.mts';
import { metaOf, registeredTables } from './services/table.mts';
import { DEFAULT_TENANT_ID, missingTenantScope, tenantScope } from './services/tenant.mts';
import { bindAppTenant, releaseAppTenant } from './services/tenant-context.mts';
import { DB, DEFAULT_TENANT, TABLE_MAP, TENANT_SCOPE } from './tokens.mts';

/** Throws `db.migrations.pending` while the database lacks a migration of `folder`. */
async function checkMigrations(app: App, db: Db, cfg: DbConfig, folder: string): Promise<void> {
  const envFile = app.config.envFile;
  let pending: string[];
  try {
    pending = await pendingMigrations(db, folder, { adopt: cfg.adopt });
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    throw new BootError(cause.code, `Boot failed in module "db": ${cause.message}`, { cause, context: { ...cause.context, module: 'db', key: 'db.migrations', envFile } });
  }
  if (pending.length > 0) {
    throw new BootError(
      'db.migrations.pending',
      `Boot failed in module "db": ${pending.length} migration(s) are pending (${pending.join(', ')}). Run \`lw db migrate\`.`,
      { context: { module: 'db', key: 'db.migrations', envFile, pending } },
    );
  }
}

/**
 * Binds `DB` (one Db for the app), `TABLE_MAP` (config `db.tables`) and `TENANT_SCOPE` (per scope).
 * `DB` names each table under the map of its app, so two apps with two maps work in one process.
 * Code outside a query reads a name with `db.tableName()` or from `TABLE_MAP`.
 * With config `db.defaultTenant`, `DEFAULT_TENANT_ID` is the ambient tenant of this app outside a
 * bound tenant: for the queries of `DB`, and in `runInAppFrame(app, fn)`.
 * The `observe` vitals line starts the vitals of `DB` with `watchDbVitals`.
 * `boot` fails with `db.table.ambiguous` when two tables of the process have one default name,
 * unless `db.renameBy` is `identity` and `db.tables` gives them two names. It runs `select 1`, so
 * a bad URL fails at boot, and fails on a pending migration when `db.migrations` is set.
 */
export const dbProvider = provider({
  name: 'db',
  requires: ['kernel'],
  config: { section: 'db', schema: dbConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<DbConfig>('db');
    const tables = checkTableMap(cfg.tables);
    app.instance(TABLE_MAP, tables);
    app.instance(DEFAULT_TENANT, cfg.defaultTenant ? DEFAULT_TENANT_ID : null);
    app.singleton(DB, (c) => openDb({ ...cfg, tables, log: c.get(LOGGER) }));
    app.scoped(TENANT_SCOPE, () => {
      if (cfg.defaultTenant) return tenantScope(DEFAULT_TENANT_ID);
      throw missingTenantScope();
    });
  },
  async boot(app) {
    const cfg = app.get(CONFIG).section<DbConfig>('db');
    const envFile = app.config.envFile;
    try {
      checkDefaultNames(registeredTables().map(metaOf), cfg.tables, cfg.renameBy);
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError)) throw cause;
      throw new BootError(cause.code, `Boot failed in module "db": ${cause.message}`, { cause, context: { ...cause.context, module: 'db', key: 'db.tables', envFile } });
    }
    const db = app.get(DB);
    const key = cfg.driver === 'pg' ? 'db.url' : 'db.dataDir';
    try {
      await db.execute(sql`select 1`);
    } catch (cause) {
      const reason = messageOf(cause);
      throw new BootError('db.connect', `Boot failed in module "db": key "${key}" gives no working database (${reason}). Check ${envFile}.`, {
        cause,
        context: { module: 'db', key, envFile },
      });
    }
    if (cfg.migrations) await checkMigrations(app, db, cfg, cfg.migrations);
    bindAppTenant(app, app.get(DEFAULT_TENANT));
  },
  async shutdown(app) {
    releaseAppTenant(app);
    await app.get(DB).close();
  },
});
