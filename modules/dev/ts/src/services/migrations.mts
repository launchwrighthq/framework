// The pending-migration gate: no surface starts on a stale schema.
import { isAbsolute, join } from 'node:path';
import { LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';

type DbModule = typeof import('@launchwrighthq/db');

/** Loads @launchwrighthq/db. It loads only for a project with a `db` section, so a run without one never pays for it. */
export type LoadDb = () => Promise<DbModule>;

export const loadDb: LoadDb = async () => {
  const db = await optionalPeer<DbModule>('@launchwrighthq/db', () => import('@launchwrighthq/db'));
  if (db === undefined) throw new LaunchwrightError('dev.db.missing', 'The project config has a db section, but @launchwrighthq/db is not installed. Install it in the project.');
  return db;
};

export interface GateOptions {
  /** Apply the pending migrations first (`dev.services.postgres.migrate`). */
  migrate?: boolean;
  load?: LoadDb;
  log?: (line: string) => void;
}

/**
 * Checks the migrations of config section `db` before any surface starts. Without a `db` section
 * it does nothing and gives `skipped`. A `pg` section without `url` takes `DATABASE_URL` from the
 * env file of the run. Throws `dev.db.pending` that names each pending migration. With a
 * drizzle-kit `db.adopt`, the baseline of the history counts as a pending migration, and `migrate`
 * adopts it first. With a `baseline` `db.adopt`, `migrate` refuses a database that has tables but
 * no baseline (`db.adopt.baseline`).
 */
export async function migrationGate(root: string, config: Record<string, unknown>, envValues: Record<string, string>, opts: GateOptions = {}): Promise<'skipped' | 'current'> {
  const raw = config.db;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'skipped';
  const db = await (opts.load ?? loadDb)();
  const section = db.withEnvUrl(raw, envValues);
  if (typeof section.dataDir === 'string' && !isAbsolute(section.dataDir)) section.dataDir = join(root, section.dataDir);
  const parsed = db.dbConfig.safeParse(section);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => `db.${i.path.map(String).join('.')} ${i.message}`);
    throw new LaunchwrightError('dev.db.config', `Config section db is invalid: ${keys.join('; ')}`, { context: { keys } });
  }
  const cfg = parsed.data;
  const dir = isAbsolute(cfg.migrations ?? '') ? cfg.migrations! : join(root, cfg.migrations ?? 'packages/db/migrations');
  const adopt = cfg.adopt?.from === 'drizzle-kit' ? { ...cfg.adopt, folder: isAbsolute(cfg.adopt.folder) ? cfg.adopt.folder : join(root, cfg.adopt.folder) } : cfg.adopt;
  const conn = await db.createDb(cfg);
  try {
    const adoptOpts = adopt === undefined ? {} : { adopt };
    if (opts.migrate) {
      const { applied, adopted } = await db.migrate(conn, dir, adoptOpts);
      if (adopted) opts.log?.(db.adoptedLine(adopted));
      opts.log?.(applied.length > 0 ? `applied migrations ${applied.join(', ')}` : 'no pending migrations');
    }
    const pending = await db.pendingMigrations(conn, dir, adoptOpts);
    if (pending.length > 0) {
      throw new LaunchwrightError(
        'dev.db.pending',
        `${pending.length} migration(s) pending: ${pending.join(', ')}. Run lw db migrate, or set dev.services.postgres.migrate to true.`,
        { context: { pending } },
      );
    }
    return 'current';
  } finally {
    await conn.close();
  }
}
