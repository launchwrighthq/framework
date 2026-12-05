// The TS half of the cross-language ledger test. `create` makes the llm tables in the test Postgres
// under suffixed names; `read` prints the rows of the ledger that Python wrote, through Drizzle.
// Usage: node --import tsx ts-ledger.mts <database url> <table suffix> create|read
import { createDb } from '@launchwrighthq/db';
import { DbLedger, PriceBook } from '../../src/store/index.mts';
import { createLlmTables } from '../../src/store/testing/index.mts';

const [url, suffix, action] = process.argv.slice(2);
if (!url || !suffix || (action !== 'create' && action !== 'read')) throw new Error('usage: ts-ledger.mts <database url> <table suffix> create|read');

const tables = { llm: { calls: `lwl_x_calls_${suffix}`, prices: `lwl_x_prices_${suffix}`, prompts: `lwl_x_prompts_${suffix}` } };
const db = await createDb({ driver: 'pg', url, tables });
try {
  if (action === 'create') {
    await createLlmTables(db);
    await new PriceBook(db).set({ driver: 'fake', model: 'fake-small', inputUsdPerMtok: 1, outputUsdPerMtok: 2, effectiveFrom: new Date('2026-01-01T00:00:00Z') });
    process.stdout.write(`${JSON.stringify({ calls: `lwl_x_calls_${suffix}`, prices: `lwl_x_prices_${suffix}` })}\n`);
  } else {
    const rows = (await new DbLedger(db).recent(10)).reverse();
    process.stdout.write(`${JSON.stringify(rows.map((r) => ({ ...r, startedAt: r.startedAt.toISOString() })))}\n`);
  }
} finally {
  await db.close();
}
