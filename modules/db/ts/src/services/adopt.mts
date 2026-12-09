// Adopts a drizzle-kit migration history: the Launchwright stream starts after its last migration.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { AdoptConfig, KitAdoptConfig } from '../config.mts';
import type { Db } from './client.mts';
import { rowsOf, tableExists } from './sql.mts';

/** The table where the drizzle-orm migrator records each applied drizzle-kit migration. */
export const KIT_TABLE = 'drizzle.__drizzle_migrations';

/** The prefix of the baseline row in the Launchwright migration table. No migration file has it. */
export const BASELINE_PREFIX = 'drizzle-kit:';

/** The snapshot format of drizzle-kit 0.31, which `generateMigration` reads. */
const KIT_SNAPSHOT_VERSION = '7';

export interface KitMigration {
  tag: string;
  /** The journal `when`: the drizzle-orm migrator stores it as `created_at`. */
  when: number;
  /** The sha256 of the file text, as the drizzle-orm migrator stores it. */
  hash: string;
  text: string;
}

export interface KitHistory {
  folder: string;
  migrations: KitMigration[];
  /** The row of the Launchwright migration table: `drizzle-kit:<last tag>`, checksum over every hash. */
  baseline: { name: string; checksum: string };
}

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

/** The drizzle-kit form of config `db.adopt`, or undefined for none or a baseline. */
export function kitAdopt(adopt: AdoptConfig | undefined): KitAdoptConfig | undefined {
  return adopt?.from === 'drizzle-kit' ? adopt : undefined;
}

async function readText(path: string, context: Record<string, unknown>): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (cause) {
    throw new LaunchwrightError('db.adopt.history', `Cannot read ${path} of the adopted drizzle-kit history.`, { cause, context: { path, ...context } });
  }
}

async function readJournal(folder: string): Promise<JournalEntry[]> {
  const path = join(folder, 'meta', '_journal.json');
  const text = await readText(path, {});
  let journal: { dialect?: unknown; entries?: unknown };
  try {
    journal = JSON.parse(text) as typeof journal;
  } catch (cause) {
    throw new LaunchwrightError('db.adopt.history', `${path} is not valid JSON.`, { cause, context: { path } });
  }
  const entries = journal.entries;
  const valid = (e: unknown): e is JournalEntry => {
    const x = e as JournalEntry;
    return typeof x?.tag === 'string' && Number.isSafeInteger(x.when) && Number.isSafeInteger(x.idx);
  };
  if (journal.dialect !== 'postgresql' || !Array.isArray(entries) || entries.length === 0 || !entries.every(valid)) {
    throw new LaunchwrightError('db.adopt.history', `${path} is not a drizzle-kit journal of postgresql with at least one entry.`, { context: { path } });
  }
  return [...entries].sort((a, b) => a.idx - b.idx);
}

/** Reads the journal and each migration file of a drizzle-kit folder, in journal order. */
export async function readKitHistory(folder: string): Promise<KitHistory> {
  const migrations: KitMigration[] = [];
  for (const entry of await readJournal(folder)) {
    const text = await readText(join(folder, `${entry.tag}.sql`), { migration: entry.tag });
    migrations.push({ tag: entry.tag, when: entry.when, hash: sha256(text), text });
  }
  const last = migrations[migrations.length - 1] as KitMigration;
  return { folder, migrations, baseline: { name: `${BASELINE_PREFIX}${last.tag}`, checksum: sha256(migrations.map((m) => m.hash).join('\n')) } };
}

/**
 * The drizzle-kit snapshot of the last journal entry, the start of the first `lw db diff`. It keeps
 * the check constraints, the identity columns and the index conditions. It drops what the
 * Launchwright snapshot does not carry (row level security, enums, sequences, views, roles,
 * schemas), so the first diff leaves those objects as they are.
 */
export async function lastKitSnapshot(folder: string): Promise<Record<string, unknown>> {
  const entries = await readJournal(folder);
  const last = entries[entries.length - 1] as JournalEntry;
  const path = join(folder, 'meta', `${last.tag.split('_')[0]}_snapshot.json`);
  let snapshot: { version?: unknown; dialect?: unknown; tables?: Record<string, Record<string, unknown>> };
  try {
    snapshot = JSON.parse(await readText(path, { migration: last.tag })) as typeof snapshot;
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('db.adopt.snapshot', `${path} is not valid JSON.`, { cause, context: { path } });
  }
  if (snapshot.version !== KIT_SNAPSHOT_VERSION || snapshot.dialect !== 'postgresql' || typeof snapshot.tables !== 'object') {
    throw new LaunchwrightError(
      'db.adopt.snapshot',
      `${path} is a drizzle-kit snapshot of version ${String(snapshot.version)}; lw db diff reads version ${KIT_SNAPSHOT_VERSION} of postgresql. Run drizzle-kit up on the folder.`,
      { context: { path, version: snapshot.version } },
    );
  }
  const tables = Object.fromEntries(
    Object.entries(snapshot.tables).map(([key, t]) => [key, { ...t, policies: {}, isRLSEnabled: false }]),
  );
  return { ...snapshot, tables, enums: {}, sequences: {}, views: {}, roles: {}, policies: {}, schemas: {} };
}

/**
 * True when `done` (the rows of the Launchwright migration table) holds the baseline of `history`.
 * A baseline row of another history throws `db.adopt.changed`.
 */
export function hasBaseline(done: Array<{ name: string; checksum: string }>, history: KitHistory): boolean {
  const rows = done.filter((r) => r.name.startsWith(BASELINE_PREFIX));
  if (rows.length === 0) return false;
  const row = rows[0] as { name: string; checksum: string };
  if (rows.length === 1 && row.name === history.baseline.name && row.checksum === history.baseline.checksum) return true;
  throw new LaunchwrightError(
    'db.adopt.changed',
    `The database holds baseline ${row.name}, which does not match the drizzle-kit history in ${history.folder} (baseline ${history.baseline.name}). Restore the history as it was when it was adopted.`,
    { context: { baseline: row.name, folder: history.folder } },
  );
}

/**
 * `applied` when the drizzle-kit table holds every migration of `history` with the same hash,
 * `empty` when the table is missing or has no row. Any other state throws and names the first
 * migration in journal order that is missing (`db.adopt.missing`) or different (`db.adopt.changed`),
 * or a row that no journal entry names (`db.adopt.unknown`).
 */
export async function kitState(db: Db, history: KitHistory): Promise<'applied' | 'empty'> {
  if (!(await tableExists(db, KIT_TABLE))) return 'empty';
  const rows = rowsOf<{ hash: string; created_at: string }>(await db.execute(sql.raw(`select hash, created_at::text as created_at from ${KIT_TABLE} order by id`)));
  if (rows.length === 0) return 'empty';
  const byWhen = new Map(rows.map((r) => [r.created_at, r.hash]));
  for (const m of history.migrations) {
    const hash = byWhen.get(String(m.when));
    if (hash === undefined) {
      throw new LaunchwrightError(
        'db.adopt.missing',
        `The database lacks drizzle-kit migration ${m.tag}: ${KIT_TABLE} has no row with created_at ${m.when}. Apply the drizzle-kit history to its end first.`,
        { context: { migration: m.tag } },
      );
    }
    if (hash !== m.hash) {
      throw new LaunchwrightError(
        'db.adopt.changed',
        `drizzle-kit migration ${m.tag} changed after it was applied: the file hash differs from the hash in ${KIT_TABLE}. Restore the file as it was applied.`,
        { context: { migration: m.tag } },
      );
    }
    byWhen.delete(String(m.when));
  }
  const [extra] = byWhen.keys();
  if (extra !== undefined) {
    throw new LaunchwrightError(
      'db.adopt.unknown',
      `${KIT_TABLE} holds a row with created_at ${extra} that no entry of ${history.folder}/meta/_journal.json names. The folder is older than the database.`,
      { context: { createdAt: extra } },
    );
  }
  return 'applied';
}
