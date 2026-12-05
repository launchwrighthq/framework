// Test helpers of @launchwrighthq/queue, exported as "@launchwrighthq/queue/testing".
import type { Db } from '@launchwrighthq/db';
import { createTables, createTestDb } from '@launchwrighthq/db/testing';
import { queueTables } from '../schema.mts';

export { queueContract } from './contract.mts';
export { queueNotifyContract } from './notify-contract.mts';

/** Creates the queue tables in `db`, with the partial indexes of contracts/jobs/table.json. */
export async function createQueueTables(db: Db): Promise<void> {
  await createTables(db, queueTables);
}

/** An in-memory PGlite Db with the queue tables. Close it after the test. */
export async function createQueueTestDb(): Promise<Db> {
  const db = await createTestDb();
  await createQueueTables(db);
  return db;
}
export { deleteRabbitVhost, rabbitTestUrl, rabbitVhost, redisTestUrl } from './services.mts';
