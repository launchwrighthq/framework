// `lw db adopt --baseline`: records the baseline migrations as applied on a database whose schema
// equals the schema that the baseline builds.
import { sql } from 'drizzle-orm';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { Db } from './client.mts';
import { dumpDiff, dumpFingerprint, normalizeDump } from './dump.mts';
import { DEFAULT_SCHEMA } from './names.mts';
import { type Applied, appliedMigrations, ensureMigrationsTable, type MigrationFile, MIGRATION_LOCK, migrationsTable, readMigrations } from './migrate.mts';

/** A scratch database that the baseline is built in. `drop` closes and removes it. */
export interface ScratchDb {
  db: Db;
  dump(): Promise<string>;
  drop(): Promise<void>;
}

export interface BaselineOptions {
  /** The database to adopt. */
  target: Db;
  /** `pg_dump --schema-only` of `target`, without the migration table. */
  dumpTarget(): Promise<string>;
  /** Makes an empty scratch database. */
  scratch(): Promise<ScratchDb>;
  /** The migration folder. */
  dir: string;
  /** The last file of the baseline (`db.adopt.through`). */
  through: string;
  /** Compare only: write nothing. */
  check?: boolean;
  /** Record the baseline also when the schemas differ (`--force-record`). Not with `check`. */
  force?: boolean;
}

export type BaselineResult =
  | { equal: true; fingerprint: string; baseline: string[]; recorded: boolean; already: boolean }
  | { equal: false; lines: string[]; total: number; baseline: string[]; recorded: boolean; already: boolean };

/** The files of `dir` up to and including `through`. Throws `db.adopt.through` when `through` is not one of them. */
export async function baselineFiles(dir: string, through: string): Promise<MigrationFile[]> {
  const files = await readMigrations(dir);
  const end = files.findIndex((f) => f.name === through);
  if (end < 0) {
    throw new LaunchwrightError('db.adopt.through', `db.adopt.through names ${through}, which is not a migration file of ${dir}.`, { context: { through, dir } });
  }
  return files.slice(0, end + 1);
}

/**
 * True when `done` holds every baseline file with its checksum, false when it holds none of them.
 * Any other state throws `db.adopt.partial` or `db.migration.changed`.
 */
function baselineState(baseline: MigrationFile[], done: Applied[]): boolean {
  const rows = new Map(done.map((r) => [r.name, r.checksum]));
  const present = baseline.filter((f) => rows.has(f.name));
  for (const f of present) {
    if (rows.get(f.name) !== f.checksum) {
      throw new LaunchwrightError('db.migration.changed', `Migration ${f.name} changed after it was recorded. Restore the file.`, { context: { migration: f.name } });
    }
  }
  if (present.length === baseline.length) return true;
  if (present.length === 0 && done.length === 0) return false;
  throw new LaunchwrightError(
    'db.adopt.partial',
    `The migration table holds ${done.length} rows but not the whole baseline (${present.length} of ${baseline.length} files). Adopt only a database with no Launchwright migration.`,
    { context: { present: present.map((f) => f.name) } },
  );
}

/** Runs each baseline file in `db`, one transaction per file. A failed statement throws `db.adopt.build`. */
async function build(db: Db, baseline: MigrationFile[]): Promise<void> {
  if (db.schema !== DEFAULT_SCHEMA) await db.execute(sql`create schema if not exists ${sql.identifier(db.schema)}`);
  for (const file of baseline) {
    await db.transaction(async (tx) => {
      for (const statement of file.statements) {
        try {
          await tx.execute(sql.raw(statement));
        } catch (cause) {
          throw new LaunchwrightError('db.adopt.build', `Baseline migration ${file.name} failed in the scratch database: ${messageOf(cause)}`, {
            cause,
            context: { migration: file.name },
          });
        }
      }
    });
  }
}

/** The normalized dump of the baseline, built in a scratch database that is dropped after. */
async function baselineDump(o: BaselineOptions, baseline: MigrationFile[]): Promise<string[]> {
  const scratch = await o.scratch();
  try {
    await build(scratch.db, baseline);
    return normalizeDump(await scratch.dump());
  } finally {
    await scratch.drop();
  }
}

/** Writes one row per baseline file under the migration lock. A row that exists stays. */
async function record(target: Db, table: string, baseline: MigrationFile[]): Promise<void> {
  await target.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${MIGRATION_LOCK})`);
    await ensureMigrationsTable(tx, table);
    for (const f of baseline) {
      await tx.execute(sql`insert into ${sql.identifier(table)} (name, checksum) values (${f.name}, ${f.checksum}) on conflict (name) do nothing`);
    }
  });
}

/**
 * Builds the baseline in a scratch database and compares the normalized `pg_dump` of both. Equal:
 * records each baseline file as applied (not with `check`, not when already recorded) and gives
 * the sha256 fingerprint. Different: gives the differing lines, and writes nothing unless `force`.
 */
export async function adoptBaseline(o: BaselineOptions): Promise<BaselineResult> {
  if (o.check && o.force) throw new LaunchwrightError('db.adopt.args', 'check writes nothing and force records the baseline. Pass one of them.');
  const baseline = await baselineFiles(o.dir, o.through);
  const table = migrationsTable(o.target.tables);
  const already = baselineState(baseline, await appliedMigrations(o.target, table));
  const built = await baselineDump(o, baseline);
  const actual = normalizeDump(await o.dumpTarget());
  const diff = dumpDiff(built, actual);
  const names = baseline.map((f) => f.name);
  const recorded = !o.check && !already && (diff.total === 0 || o.force === true);
  if (recorded) await record(o.target, table, baseline);
  if (diff.total > 0) return { equal: false, ...diff, baseline: names, recorded, already };
  return { equal: true, fingerprint: dumpFingerprint(built), baseline: names, recorded, already };
}
