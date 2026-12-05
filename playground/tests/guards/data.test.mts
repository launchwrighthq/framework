// The table rename, source side: the renamed audit table keeps its name in the migration, the schema
// snapshot and the generated Python tables, where `tables/_base.py` holds every framework module
// table. The check reads these files, so it is a guard. The queries on audit_events are in
// tests/integration/data.test.mts.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAYGROUND } from '../support/playground.mts';

describe('table names', () => {
  it('uses audit_events in the migration, the snapshot and the generated Python tables', async () => {
    const migration = await readFile(join(PLAYGROUND, 'packages/db/migrations/0000_init.sql'), 'utf8');
    expect(migration).toContain('CREATE TABLE "audit_events"');
    expect(migration).not.toContain('"audit_log"');
    const snapshot = JSON.parse(await readFile(join(PLAYGROUND, 'contracts/db/snapshot.json'), 'utf8')) as { tables: Array<{ identifier: string; name: string }> };
    expect(snapshot.tables.find((t) => t.identifier === 'audit_log')?.name).toBe('audit_events');
    const python = await readFile(join(PLAYGROUND, 'apps/ai/src/playground_ai/tables/_base.py'), 'utf8');
    expect(python).toMatch(/audit_log = sa\.Table\(\n {4}'audit_events',/);
  });
});
