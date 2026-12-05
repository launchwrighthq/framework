import pg from 'pg';
import { databaseUrl, serverUrl } from '../../src/testing/template.mts';

let count = 0;

async function onServer(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: serverUrl() });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * An empty database on the test Postgres for one test, for a case that changes the database state
 * that a worker clone keeps between runs. `drop()` removes it; call it in `afterEach`, after the
 * test closes its connections. The drop has no FORCE: the test role may not terminate an autovacuum
 * worker, and a plain drop stops it.
 */
export async function scratchDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  count += 1;
  const name = `lwdb_scratch_${process.pid}_${count}`;
  await onServer(`drop database if exists "${name}"`);
  await onServer(`create database "${name}"`);
  return { url: databaseUrl(serverUrl(), name), drop: () => onServer(`drop database if exists "${name}"`) };
}
