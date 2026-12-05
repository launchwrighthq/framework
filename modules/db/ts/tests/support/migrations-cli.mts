// The TS half of the pending-migration test (modules/db/py/tests/integration/services/test_migrations.py).
// Usage: node --import tsx migrations-cli.mts <pending | migrate> <postgres url> <migration folder>
// Prints one JSON line: { "pending": [...] }, { "applied": [...] } or { "error": "<code>" }.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { createDb, migrate, pendingMigrations } from '../../src/index.mts';

const [action, url, dir] = process.argv.slice(2);
if ((action !== 'pending' && action !== 'migrate') || !url || !dir) throw new Error('usage: migrations-cli.mts <pending | migrate> <postgres url> <migration folder>');

const db = await createDb({ driver: 'pg', url });
try {
  const result = action === 'pending' ? { pending: await pendingMigrations(db, dir) } : { applied: (await migrate(db, dir)).applied };
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  if (!(error instanceof LaunchwrightError)) throw error;
  process.stdout.write(`${JSON.stringify({ error: error.code })}\n`);
} finally {
  await db.close();
}
