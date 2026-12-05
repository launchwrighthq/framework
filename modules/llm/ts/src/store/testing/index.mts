// Test helpers of the llm tables, exported as "@launchwrighthq/llm/store/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { llmTables } from '../schema.mts';

/** Creates the llm tables in `db`. */
export async function createLlmTables(db: Db): Promise<void> {
  await createTables(db, llmTables);
}

/** An in-memory PGlite Db with the llm tables. Close it after the test. */
export async function createLlmTestDb(): Promise<Db> {
  const db = await createTestDb();
  await createLlmTables(db);
  return db;
}
