import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { sql } from 'drizzle-orm';
import { buildSnapshot, type Db, writeDiff } from '../../src/index.mts';
import { sessions, users } from './auth-schema.mts';

/** A migration folder in the worker temp folder with `files`. */
export async function migrationDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-migrations-'));
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}

/** The migration folder that `lw db diff` writes for the auth tables. */
export async function generatedMigrations(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-db-generated-'));
  await writeDiff({ dir, name: 'auth', snapshot: buildSnapshot([users, sessions]) });
  return dir;
}

/** The rows of `query`. */
export const rows = async (db: Db, query: ReturnType<typeof sql>) => (await db.execute(query)).rows as Array<Record<string, unknown>>;
