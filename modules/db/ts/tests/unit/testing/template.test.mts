import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { laneNumber } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { applySchema, databaseNames, databaseUser, recordedTablesSchemas, recordTablesSchema, schemaHash, sourceTemplate } from '../../../src/testing/template.mts';
import { col, type Db, openDb, table } from '../../../src/index.mts';
import { AUDIT_MAP, auditLog, productAuditLog } from '../../support/audit-log-pair.mts';
import { ARCHIVED_COLUMN, KIT_BASELINE, KIT_HISTORY, KIT_TAGS, kitHistoryCopy } from '../../support/drizzle-kit.mts';
import { migrationDir, rows } from '../../support/migrations.mts';

async function checkoutWithTestFile(): Promise<{ checkout: string; file: string }> {
  const checkout = await mkdtemp(join(tmpdir(), 'lw-'));
  const file = join(checkout, 'store.test.mts');
  await writeFile(file, '');
  return { checkout, file };
}

describe('recordTablesSchema', () => {
  it('keeps every schema that one run of a test file used', async () => {
    const { checkout, file } = await checkoutWithTestFile();
    recordTablesSchema(checkout, file, 'aaaaaaaa', 'p1');
    recordTablesSchema(checkout, file, 'bbbbbbbb', 'p1');
    expect([...recordedTablesSchemas(checkout)].sort()).toEqual(['aaaaaaaa', 'bbbbbbbb']);
  });

  it('replaces the schemas of the last run of the test file', async () => {
    const { checkout, file } = await checkoutWithTestFile();
    recordTablesSchema(checkout, file, 'aaaaaaaa', 'p1');
    recordTablesSchema(checkout, file, 'cccccccc', 'p2');
    expect([...recordedTablesSchemas(checkout)]).toEqual(['cccccccc']);
  });
});

describe('recordedTablesSchemas', () => {
  it('leaves out the schemas of a removed test file', async () => {
    const { checkout, file } = await checkoutWithTestFile();
    recordTablesSchema(checkout, file, 'aaaaaaaa', 'p1');
    await rm(file);
    expect([...recordedTablesSchemas(checkout)]).toEqual([]);
  });
});

describe('sourceTemplate', () => {
  it('refuses a tables schema without its test file', async () => {
    const items = table('test', 'items', { id: col.id() });
    await expect(sourceTemplate({ tables: [items] })).rejects.toMatchObject({ code: 'db.testing.schema' });
  });
});

describe('applySchema', () => {
  const opened: Db[] = [];
  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close();
  });

  it('applies the adopted drizzle-kit history, the baseline row and then the migration files', async () => {
    const db = openDb({ driver: 'pglite' });
    opened.push(db);
    const migrations = await migrationDir({ '0000_notes_archived.sql': `${ARCHIVED_COLUMN}\n` });
    await applySchema(db, { migrations, adopt: { from: 'drizzle-kit', folder: KIT_HISTORY } });
    expect(await rows(db, sql`select name from db_migrations order by name`)).toEqual([{ name: '0000_notes_archived.sql' }, { name: KIT_BASELINE }]);
    expect(await rows(db, sql`select conname from pg_constraint where conname = 'notes_body_length'`)).toEqual([{ conname: 'notes_body_length' }]);
  });

  it('refuses an adopted history without a migration folder', async () => {
    const db = openDb({ driver: 'pglite' });
    opened.push(db);
    await expect(applySchema(db, { adopt: { from: 'drizzle-kit', folder: KIT_HISTORY } })).rejects.toMatchObject({ code: 'db.testing.schema' });
  });
});

describe('schemaHash', () => {
  it('changes when the adopted drizzle-kit history changes', async () => {
    const migrations = await migrationDir({ '0000_notes_archived.sql': `${ARCHIVED_COLUMN}\n` });
    const folder = await kitHistoryCopy();
    const plain = await schemaHash({ migrations });
    const adopted = await schemaHash({ migrations, adopt: { from: 'drizzle-kit', folder } });
    expect(adopted).not.toBe(plain);
    await writeFile(join(folder, `${KIT_TAGS[2]}.sql`), 'CREATE INDEX "notes_body_index" ON "notes" ("body");');
    expect(await schemaHash({ migrations, adopt: { from: 'drizzle-kit', folder } })).not.toBe(adopted);
  });

  it('hashes a pair with one default name under renameBy identity and the map that renames one', async () => {
    const tables = [auditLog, productAuditLog];
    const mapped = await schemaHash({ tables, tableMap: AUDIT_MAP, renameBy: 'identity' });
    expect(mapped).toMatch(/^[0-9a-f]{8}$/);
    expect(await schemaHash({ tables, tableMap: { audit: { log: 'audit_rows' } }, renameBy: 'identity' })).not.toBe(mapped);
    await expect(schemaHash({ tables, renameBy: 'identity' })).rejects.toMatchObject({ code: 'db.table.ambiguous' });
  });
});

describe('databaseNames', () => {
  const checkout = '/home/dev/project';
  const schema = 'abcd1234';

  it('gives two users of one checkout two sets of names', () => {
    const alice = databaseNames(checkout, schema, 'alice');
    const bob = databaseNames(checkout, schema, 'bob');
    expect(alice.template).not.toBe(bob.template);
    expect(alice.worker(1)).not.toBe(bob.worker(1));
  });

  it('hashes the text user@checkout into the first name part', () => {
    const owner = createHash('sha256').update(`alice@${checkout}`).digest('hex').slice(0, 8);
    const names = databaseNames(checkout, schema, 'alice', 0);
    expect(names.template).toBe(`lwt_${owner}_${schema}_tpl`);
    expect(names.worker(3)).toBe(`lwt_${owner}_${schema}_w3`);
  });

  it('gives lane 0 names when LW_TEST_LANE is unset', () => {
    const owner = createHash('sha256').update(`alice@${checkout}`).digest('hex').slice(0, 8);
    expect(databaseNames(checkout, schema, 'alice', laneNumber({})).worker(1)).toBe(`lwt_${owner}_${schema}_w1`);
  });

  it('hashes the text user@checkout#lane for a lane from 1', () => {
    const owner = createHash('sha256').update(`alice@${checkout}#1`).digest('hex').slice(0, 8);
    const names = databaseNames(checkout, schema, 'alice', 1);
    expect(names.template).toBe(`lwt_${owner}_${schema}_tpl`);
    expect(names.worker(1)).not.toBe(databaseNames(checkout, schema, 'alice', 0).worker(1));
  });
});

describe('databaseUser', () => {
  it('reads the decoded user of a server URL', () => {
    expect(databaseUser('postgresql://dev%40box:secret@127.0.0.1:5432/postgres')).toBe('dev@box');
  });

  it('gives the empty user for a URL without one', () => {
    expect(databaseUser('postgresql://127.0.0.1:5432/postgres')).toBe('');
  });
});
