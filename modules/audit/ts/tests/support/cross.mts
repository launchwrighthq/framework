// The TS half of the cross-language test (modules/audit/py/tests/integration/test_cross_language.py).
// Usage: node --import tsx cross.mts setup <postgres url> <table>
//        node --import tsx cross.mts read <postgres url> <table> <tenant id> <limit>
//        node --import tsx cross.mts page <postgres url> <table> <tenant id> <limit> <order> [cursor]
// `setup` creates the audit table under the given name and records the row of `fixtures/sample.json`.
// `read` pages through the rows of one tenant with the keyset cursor and prints them as one JSON line.
// `page` prints the ids and the next cursor of one page in the given order.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSnapshot, createDb, diffSnapshots, EMPTY_SNAPSHOT } from '@launchwrighthq/db';
import { sql } from 'drizzle-orm';
import { auditLog, type AuditEntry, type AuditOrder, type AuditRecordInput, AuditService } from '../../src/index.mts';

const [command, url, name, tenantId, limit, order, pageCursor] = process.argv.slice(2);
if (!command || !url || !name) throw new Error('usage: cross.mts setup|read <postgres url> <table> [tenant id] [limit]');

const db = await createDb({ driver: 'pg', url, tables: { audit: { log: name } } });
const log = new AuditService(db, { redact: ['phone'], maxLimit: 50 });
try {
  if (command === 'setup') {
    for (const statement of await diffSnapshots(EMPTY_SNAPSHOT, buildSnapshot([auditLog], db.tables))) await db.execute(sql.raw(statement));
    const sample = JSON.parse(await readFile(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'sample.json'), 'utf8')) as AuditRecordInput;
    const entry = await log.record(sample);
    process.stdout.write(`${JSON.stringify({ id: entry.id })}\n`);
  } else if (command === 'read') {
    if (!tenantId || !limit) throw new Error('read needs <tenant id> <limit>');
    const rows: AuditEntry[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await log.query({ tenantId, limit: Number(limit), cursor });
      rows.push(...page.rows);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    process.stdout.write(`${JSON.stringify({ pages, rows })}\n`);
  } else if (command === 'page') {
    if (!tenantId || !limit || !order) throw new Error('page needs <tenant id> <limit> <order>');
    const page = await log.query({ tenantId, limit: Number(limit), order: order as AuditOrder, cursor: pageCursor ?? null });
    process.stdout.write(`${JSON.stringify({ ids: page.rows.map((r) => r.id), nextCursor: page.nextCursor })}\n`);
  } else {
    throw new Error(`unknown command ${command}`);
  }
} finally {
  await db.close();
}
