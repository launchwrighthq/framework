import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate as drizzleMigrate } from 'drizzle-orm/pglite/migrator';
import { sql } from 'drizzle-orm';
import { index } from 'drizzle-orm/pg-core';
import { check, col, type Db, table } from '../../src/index.mts';
import { FIXTURES } from './paths.mts';

/** A drizzle-kit history of three migrations: `users`, `notes`, a check constraint and an index. */
export const KIT_HISTORY = join(FIXTURES, 'drizzle-kit');

/** The tags of KIT_HISTORY in journal order. */
export const KIT_TAGS = ['0000_init', '0001_note_created_at', '0002_notes_user_index'];

/** The baseline row name that adopting KIT_HISTORY writes. */
export const KIT_BASELINE = `drizzle-kit:${KIT_TAGS.at(-1)}`;

/** A drizzle-kit history of one migration: `events`, with two identity columns, a check constraint and a partial index. */
export const KIT_IDENTITY_HISTORY = join(FIXTURES, 'drizzle-kit-identity');

/** A drizzle-kit history of one migration: `counters`, with number and boolean defaults and a UNIQUE NULLS NOT DISTINCT. */
export const KIT_DEFAULTS_HISTORY = join(FIXTURES, 'drizzle-kit-defaults');

/** A copy of KIT_HISTORY in the worker temp folder, for a test that changes it. */
export async function kitHistoryCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-kit-'));
  await cp(KIT_HISTORY, dir, { recursive: true });
  return dir;
}

/** Migrates `db` with the plain drizzle-orm migrator, as a project without Launchwright does. */
export async function drizzleKitMigrate(db: Db, folder: string = KIT_HISTORY): Promise<void> {
  await drizzleMigrate(db.orm as unknown as PgliteDatabase, { migrationsFolder: folder });
}

/** The tables of KIT_HISTORY as Launchwright tables, plus one new column: `notes.archived`. */
export const kitUsers = table('app', 'users', { id: col.id(), email: col.text().unique() });
export const kitNotes = table(
  'app',
  'notes',
  { id: col.id(), userId: col.ref(() => kitUsers.id), body: col.text(), createdAt: col.createdAt(), archived: col.bool().default(false) },
  (t) => [index('notes_user_id_index').on(t.userId), check('notes_body_length', sql`length(${t.body}) > 0`)],
);

/** The one statement between the end of KIT_HISTORY and the Launchwright tables. */
export const ARCHIVED_COLUMN = 'ALTER TABLE "notes" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;';
