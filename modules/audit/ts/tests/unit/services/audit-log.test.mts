import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Actor, type AuditCsvColumn, auditLog, type AuditOrder, type AuditRecordInput, AuditService, CSV_HEADER, csvCell, SYSTEM_TENANT_ID } from '../../../src/index.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const T2 = '0190f0f0-0000-7000-8000-000000000002';
const ann: Actor = { userId: 'user-ann', tenantId: T1, via: 'session' };

let db: Db;
let log: AuditService;

beforeEach(async () => {
  db = await createTestDb([auditLog]);
  log = new AuditService(db, { redact: ['phone'], maxLimit: 50 });
});
afterEach(async () => db.close());

function input(over: Partial<AuditRecordInput> = {}): AuditRecordInput {
  return { actor: ann, action: 'notes.publish', entity: 'note', entityId: 'c1', before: null, after: null, tenantId: T1, ...over };
}

describe('record', () => {
  it('stores the actor, the channel and only the changed keys, redacted', async () => {
    const entry = await log.record(
      input({
        before: { name: 'Welcome', status: 'draft', token: 'a', phone: '1' },
        after: { name: 'Welcome', status: 'published', token: 'b', phone: '1' },
        meta: { ip: '10.0.0.1', authorization: 'Bearer x' },
      }),
    );
    expect(entry).toMatchObject({
      tenantId: T1,
      actorId: 'user-ann',
      impersonatorId: null,
      via: 'session',
      action: 'notes.publish',
      entity: 'note',
      entityId: 'c1',
      before: { status: 'draft', token: '[redacted]' },
      after: { status: 'published', token: '[redacted]' },
      meta: { ip: '10.0.0.1', authorization: '[redacted]' },
    });
    expect(entry.at).toBeInstanceOf(Date);
    const [stored] = (await db.execute(sql`select before, after from audit_log`)).rows as Array<Record<string, unknown>>;
    expect(stored).toEqual({ before: { status: 'draft', token: '[redacted]' }, after: { status: 'published', token: '[redacted]' } });
  });

  it('records the impersonated user and the real user for an impersonated write', async () => {
    const entry = await log.record(input({ actor: { userId: 'user-bob', tenantId: T1, via: 'session', impersonatorId: 'user-admin' } }));
    expect(entry).toMatchObject({ actorId: 'user-bob', impersonatorId: 'user-admin' });
  });

  it('takes `via` from the input before the actor, and stores null when neither has one', async () => {
    expect((await log.record(input({ via: 'mcp' }))).via).toBe('mcp');
    expect((await log.record(input({ actor: { userId: 'job', tenantId: T1 } }))).via).toBeNull();
  });

  it('refuses a bad row', async () => {
    await expect(log.record(input({ action: '' }))).rejects.toMatchObject({ code: 'audit.record.invalid' });
    await expect(log.record(input({ via: 'fax' as never }))).rejects.toMatchObject({ code: 'audit.record.invalid' });
    await expect(log.record(input({ tenantId: 'not-a-uuid' }))).rejects.toMatchObject({ code: 'db.tenant.invalid' });
  });

  it('has no update or delete API', () => {
    const api = log as unknown as Record<string, unknown>;
    for (const name of ['update', 'delete', 'remove', 'edit']) expect(api[name]).toBeUndefined();
  });
});

describe('query', () => {
  it('gives the rows of one tenant only, newest first', async () => {
    await log.record(input({ entityId: 'a' }));
    await log.record(input({ entityId: 'b', tenantId: T2, actor: { ...ann, tenantId: T2 } }));
    await log.record(input({ entityId: 'c' }));
    const page = await log.query({ tenantId: T1, limit: 10 });
    expect(page.rows.map((r) => r.entityId)).toEqual(['c', 'a']);
    expect(page.nextCursor).toBeNull();
  });

  it('filters by actor, entity, entity id, action and date range', async () => {
    await log.record(input({ entityId: 'a' }));
    await log.record(input({ entityId: 'b', action: 'notes.delete' }));
    await log.record(input({ entityId: 'c', entity: 'user', actor: { ...ann, userId: 'user-bob' } }));
    await db.execute(sql`update audit_log set at = '2020-01-01T00:00:00Z' where entity_id = 'a'`);
    // Fixed times, so b and c never share a timestamp and their order does not depend on the id.
    await db.execute(sql`update audit_log set at = '2022-01-01T00:00:00Z' where entity_id = 'b'`);
    await db.execute(sql`update audit_log set at = '2022-01-02T00:00:00Z' where entity_id = 'c'`);

    const ids = async (q: Record<string, unknown>) => (await log.query({ tenantId: T1, limit: 10, ...q })).rows.map((r) => r.entityId);
    expect(await ids({ actor: 'user-bob' })).toEqual(['c']);
    expect(await ids({ entity: 'note' })).toEqual(['b', 'a']);
    expect(await ids({ entity: 'note', entityId: 'a' })).toEqual(['a']);
    expect(await ids({ action: 'notes.delete' })).toEqual(['b']);
    expect(await ids({ from: new Date('2021-01-01T00:00:00Z') })).toEqual(['c', 'b']);
    expect(await ids({ to: new Date('2021-01-01T00:00:00Z') })).toEqual(['a']);
  });

  it('pages with a keyset cursor, without a gap or a repeat for rows in the same millisecond', async () => {
    for (let i = 0; i < 7; i += 1) await log.record(input({ entityId: `e${i}` }));
    // Five rows share one millisecond, and two of those share one microsecond.
    await db.execute(sql`update audit_log set at = '2000-01-01T00:00:00.123456Z' where entity_id in ('e1', 'e2')`);
    await db.execute(sql`update audit_log set at = '2000-01-01T00:00:00.123400Z' where entity_id in ('e3', 'e4')`);
    await db.execute(sql`update audit_log set at = '2000-01-01T00:00:00.123999Z' where entity_id = 'e5'`);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await log.query({ tenantId: T1, limit: 2, cursor });
      seen.push(...page.rows.map((r) => r.entityId ?? ''));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(4);
    expect([...seen].sort()).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(seen.slice(0, 2).sort()).toEqual(['e0', 'e6']);
    expect(seen[2]).toBe('e5');
  });

  it('refuses a bad limit and a bad cursor', async () => {
    await expect(log.query({ tenantId: T1, limit: 0 })).rejects.toMatchObject({ code: 'db.page.invalid' });
    await expect(log.query({ tenantId: T1, limit: 51 })).rejects.toMatchObject({ code: 'db.page.invalid' });
    await expect(log.query({ tenantId: T1, limit: 5, cursor: 'nope' })).rejects.toMatchObject({ code: 'audit.query.cursor' });
  });

  it('finds the text q in the action, entity, entity id, actor and reason, in any case', async () => {
    await log.record(input({ entityId: 'by-action', action: 'Invoices.Refund' }));
    await log.record(input({ entityId: 'by-entity', entity: 'invoice-line' }));
    await log.record(input({ entityId: 'invoice-9' }));
    await log.record(input({ entityId: 'by-actor', actor: { ...ann, userId: 'svc-INVOICE' } }));
    await log.record(input({ entityId: 'by-reason', reason: 'wrong invoice total' }));
    await log.record(input({ entityId: 'none', meta: { invoice: 1 } }));
    const page = await log.query({ tenantId: T1, limit: 10, q: 'invoice' });
    expect(page.rows.map((r) => r.entityId).sort()).toEqual(['by-action', 'by-actor', 'by-entity', 'by-reason', 'invoice-9']);
  });

  it('matches the wildcard characters of q only as themselves', async () => {
    await log.record(input({ entityId: '50%_off' }));
    await log.record(input({ entityId: '50xyoff' }));
    expect((await log.query({ tenantId: T1, limit: 10, q: '%_' })).rows.map((r) => r.entityId)).toEqual(['50%_off']);
  });

  it('pages oldest first with order asc and the cursor', async () => {
    for (let i = 0; i < 5; i += 1) await log.record(input({ entityId: `e${i}` }));
    for (let i = 0; i < 5; i += 1) await db.execute(sql`update audit_log set at = ${`2001-01-0${i + 1}T00:00:00Z`} where entity_id = ${`e${i}`}`);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await log.query({ tenantId: T1, limit: 2, order: 'asc', cursor });
      seen.push(...page.rows.map((r) => r.entityId ?? ''));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(['e0', 'e1', 'e2', 'e3', 'e4']);
  });

  it('refuses an order other than asc and desc', async () => {
    await expect(log.query({ tenantId: T1, limit: 5, order: 'up' as never })).rejects.toMatchObject({ code: 'audit.query.order' });
  });
});

describe('system rows', () => {
  it('records a row of a system actor under SYSTEM_TENANT_ID', async () => {
    const actor = Actor.system('nightly-sync');
    expect(actor).toEqual({ userId: 'system:nightly-sync', tenantId: SYSTEM_TENANT_ID, via: 'system' });
    const entry = await log.record(input({ actor, tenantId: SYSTEM_TENANT_ID }));
    expect(entry).toMatchObject({ tenantId: SYSTEM_TENANT_ID, actorId: 'system:nightly-sync', via: 'system' });
    expect((await log.query({ tenantId: SYSTEM_TENANT_ID, limit: 5 })).rows.map((r) => r.id)).toEqual([entry.id]);
  });

  it('refuses a system actor with an empty name', () => {
    expect(() => Actor.system(' ')).toThrow(expect.objectContaining({ code: 'audit.record.invalid' }));
  });
});

describe('the allow list', () => {
  it('keeps a key of allow that the word rule redacts, and still redacts a key of redact', async () => {
    const allowing = new AuditService(db, { redact: ['phone'], allow: ['sort_key', 'phone'], maxLimit: 50 });
    const entry = await allowing.record(input({ before: null, after: { sort_key: 'b', api_key: 'k', phone: '1' }, meta: { sort_key: 'a' } }));
    expect(entry.after).toEqual({ sort_key: 'b', api_key: '[redacted]', phone: '[redacted]' });
    expect(entry.meta).toEqual({ sort_key: 'a' });
  });
});

describe('prune', () => {
  it('deletes the rows of every tenant older than the date and gives the count', async () => {
    await log.record(input({ entityId: 'old1' }));
    await log.record(input({ entityId: 'old2', tenantId: T2, actor: { ...ann, tenantId: T2 } }));
    await log.record(input({ entityId: 'new' }));
    await db.execute(sql`update audit_log set at = '2020-01-01T00:00:00Z' where entity_id like 'old%'`);
    expect(await log.prune(new Date('2021-01-01T00:00:00Z'))).toBe(2);
    expect((await log.query({ tenantId: T1, limit: 10 })).rows.map((r) => r.entityId)).toEqual(['new']);
    await expect(log.prune(new Date('nope'))).rejects.toMatchObject({ code: 'audit.prune.invalid' });
  });
});

describe('reason and ip', () => {
  it('stores the reason and the client address in their own columns', async () => {
    const entry = await log.record(input({ reason: 'Customer asked by mail', ip: '203.0.113.9' }));
    expect(entry).toMatchObject({ reason: 'Customer asked by mail', ip: '203.0.113.9' });
    const [row] = (await log.query({ tenantId: T1, limit: 1 })).rows;
    expect(row).toMatchObject({ reason: 'Customer asked by mail', ip: '203.0.113.9' });
  });

  it('stores null for a row without a reason or an address', async () => {
    expect(await log.record(input())).toMatchObject({ reason: null, ip: null });
  });
});

describe('csvCell', () => {
  it.each([
    ['=SUM(A1:A2)', "'=SUM(A1:A2)"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@cmd', "'@cmd"],
    ['\tx', "'\tx"],
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['=a,"b"', '"\'=a,""b"""'],
  ])('guards and quotes the cell %j', (value, cell) => {
    expect(csvCell(value)).toBe(cell);
  });

  it('writes an empty cell for null', () => {
    expect(csvCell(null)).toBe('');
  });
});

describe('exportCsv', () => {
  it('writes the matching rows of the tenant newest first with the formula guard', async () => {
    await log.record(input({ entityId: 'c1', reason: '=HYPERLINK("x")', ip: '10.0.0.1' }));
    await log.record(input({ entityId: 'c2', action: 'notes.delete' }));
    await log.record(input({ entityId: 'other', tenantId: T2, actor: { ...ann, tenantId: T2 } }));
    const csv = await log.exportCsv({ tenantId: T1, action: 'notes.publish' });
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(CSV_HEADER.join(','));
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(',notes.publish,note,c1,"\'=HYPERLINK(""x"")",10.0.0.1,');
    expect(lines[2]).toBe('');
  });

  it('records an audit.export row with the filters when an actor exports', async () => {
    await log.record(input());
    await log.exportCsv({ tenantId: T1, entity: 'note' }, { actor: ann, ip: '10.0.0.2' });
    const page = await log.query({ tenantId: T1, action: 'audit.export', limit: 5 });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ entity: 'audit', entityId: 'csv', ip: '10.0.0.2', meta: { entity: 'note', rows: 1 } });
  });

  it('exports the rows that match q oldest first with order asc, and records q in the export row', async () => {
    await log.record(input({ entityId: 'first', reason: 'refund' }));
    await log.record(input({ entityId: 'second', reason: 'Refund again' }));
    await log.record(input({ entityId: 'other' }));
    await db.execute(sql`update audit_log set at = '2001-01-01T00:00:00Z' where entity_id = 'first'`);
    const csv = await log.exportCsv({ tenantId: T1, q: 'refund', order: 'asc' }, { actor: ann });
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain(',first,refund,');
    expect(lines[2]).toContain(',second,Refund again,');
    const [row] = (await log.query({ tenantId: T1, action: 'audit.export', limit: 5 })).rows;
    expect(row?.meta).toEqual({ q: 'refund', order: 'asc', rows: 2 });
  });

  it('refuses an export above exportMax and writes nothing', async () => {
    const small = new AuditService(db, { redact: [], maxLimit: 50, exportMax: 1 });
    await small.record(input({ entityId: 'a' }));
    await small.record(input({ entityId: 'b' }));
    await expect(small.exportCsv({ tenantId: T1 }, { actor: ann })).rejects.toMatchObject({ code: 'audit.export.too-large' });
    expect((await small.query({ tenantId: T1, action: 'audit.export', limit: 5 })).rows).toEqual([]);
  });
});

interface SampleAudit {
  rows: Array<{ operator: string; action: string; target: string; reason: string; ip?: string; detail?: string; createdAt: string }>;
  csv: {
    header: string[];
    exports: Array<{ action: string; line: string; cells: string[] }>;
    exportRow: { action: string; target: string; ip: string; detail: Record<string, unknown> };
  };
  csvCell: Array<{ value: string | null; cell: string }>;
}

const sampleApp = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'sample-app', 'audit-export.json'), 'utf8')) as SampleAudit;

/** The columns of the sample CSV header, read from the stored rows. */
const SAMPLE_COLUMNS: AuditCsvColumn[] = [
  { name: 'created_at', value: (r) => r.at.toISOString() },
  { name: 'operator', value: (r) => r.actorId },
  { name: 'action', value: (r) => r.action },
  { name: 'target', value: (r) => (r.entity === null ? null : `${r.entity}:${r.entityId ?? ''}`) },
  { name: 'reason', value: (r) => r.reason },
  { name: 'detail', value: (r) => (typeof r.meta?.['detail'] === 'string' ? r.meta['detail'] : null) },
  { name: 'ip', value: (r) => r.ip },
];

/** A sample target such as `user:x` as the entity and the entity id. */
function splitTarget(target: string): { entity: string; entityId: string } {
  const at = target.indexOf(':');
  return { entity: target.slice(0, at), entityId: target.slice(at + 1) };
}

/**
 * Records the sample rows with their own times. A job of the sample app is the actor `system`.
 * `metaOf` gives the `meta` of a row with a detail: by default the detail as JSON.
 */
async function recordSampleRows(metaOf: (detail: string) => Record<string, unknown> = (d) => JSON.parse(d) as Record<string, unknown>): Promise<void> {
  for (const row of sampleApp.rows) {
    const { entity, entityId } = splitTarget(row.target);
    await log.record({
      actor: { userId: row.operator, tenantId: T1 },
      action: row.action,
      entity,
      entityId,
      before: null,
      after: null,
      tenantId: T1,
      reason: row.reason,
      ip: row.ip ?? null,
      ...(row.detail !== undefined ? { meta: metaOf(row.detail) } : {}),
    });
    await db.execute(sql`update audit_log set at = ${row.createdAt}::timestamptz where action = ${row.action}`);
  }
}

/**
 * The framework CSV line that holds the cells of a sample CSV line, column by column, up to the
 * `meta` cell, which is last. `meta` is jsonb, so Postgres keeps the keys of a detail in its own
 * order, and a test compares that cell as JSON.
 */
function frameworkPrefix(sampleCells: string[]): string {
  const sample = Object.fromEntries(sampleApp.csv.header.map((name, i) => [name, sampleCells[i] ?? '']));
  const { entity, entityId } = splitTarget(sample.target ?? '');
  const cells: Record<string, string> = { at: sample.created_at ?? '', actor_id: sample.operator ?? '', action: sample.action ?? '', entity, entity_id: entityId, reason: sample.reason ?? '', ip: sample.ip ?? '' };
  return CSV_HEADER.map((name) => (name === 'meta' ? '' : (cells[name] ?? ''))).join(',');
}

/** The JSON value of a quoted CSV cell, or null for an empty cell. */
function jsonCell(cell: string): unknown {
  return cell === '' ? null : JSON.parse(cell.slice(1, -1).replaceAll('""', '"'));
}

describe('the audit log of a sample app', () => {
  it('stores the reason and the address of each sample row, and null for a job', async () => {
    await recordSampleRows();
    const rows = (await log.query({ tenantId: T1, limit: 10 })).rows;
    for (const row of sampleApp.rows) expect(rows.find((r) => r.action === row.action)).toMatchObject({ actorId: row.operator, reason: row.reason, ip: row.ip ?? null });
  });

  it.each(sampleApp.csvCell.map((c) => [c.value, c.cell] as const))('guards and quotes the sample cell %j', (value, cell) => {
    expect(csvCell(value)).toBe(cell);
  });

  it.each(sampleApp.csv.exports.map((e) => [e.action, e] as const))('exports the %s row with the cells of the sample CSV', async (action, sample) => {
    expect(sample.cells.join(',')).toBe(sample.line);
    await recordSampleRows();
    const lines = (await log.exportCsv({ tenantId: T1, action })).split('\r\n');
    expect([lines[0], lines.length, lines[2]]).toEqual([CSV_HEADER.join(','), 3, '']);
    const prefix = frameworkPrefix(sample.cells);
    expect(lines[1]?.slice(0, prefix.length)).toBe(prefix);
    const detail = sample.cells[sampleApp.csv.header.indexOf('detail')] ?? '';
    expect(jsonCell(lines[1]?.slice(prefix.length) ?? '')).toEqual(jsonCell(detail));
  });

  it.each(sampleApp.csv.exports.map((e) => [e.action, e] as const))('exports the %s line of the sample CSV with its own columns', async (action, sample) => {
    // The sample app keeps its detail text in `meta.detail` and names the entity and its id one target.
    await recordSampleRows((detail) => ({ detail }));
    const lines = (await log.exportCsv({ tenantId: T1, action }, { columns: SAMPLE_COLUMNS })).split('\r\n');
    expect(lines).toEqual([sampleApp.csv.header.join(','), sample.line, '']);
  });

  it('refuses an empty column list or a column without a name', async () => {
    const refused = { code: 'audit.export.columns' };
    await expect(log.exportCsv({ tenantId: T1 }, { columns: [] })).rejects.toMatchObject(refused);
    await expect(log.exportCsv({ tenantId: T1 }, { columns: [{ name: '', value: () => null }] })).rejects.toMatchObject(refused);
  });

  it('records the export with the filter, the row count and the address of the exporter', async () => {
    await recordSampleRows();
    const { exportRow } = sampleApp.csv;
    const { entity, entityId } = splitTarget(exportRow.target);
    await log.exportCsv({ tenantId: T1, action: exportRow.detail.action as string }, { actor: ann, ip: exportRow.ip });
    const [row] = (await log.query({ tenantId: T1, action: exportRow.action, limit: 5 })).rows;
    expect(row).toMatchObject({ entity, entityId, ip: exportRow.ip, meta: { action: exportRow.detail.action, rows: exportRow.detail.rows } });
  });
});

/** Records rows with the given actor, action, entity id and entity (default `note`), each one second after the one before. */
async function seed(rows: Array<{ actor: string; action: string; id: string; entity?: string | null }>): Promise<void> {
  for (const [i, row] of rows.entries()) {
    await log.record(input({ actor: { ...ann, userId: row.actor }, action: row.action, entityId: row.id, ...(row.entity !== undefined ? { entity: row.entity } : {}) }));
    await db.execute(sql`update audit_log set at = ${new Date(Date.UTC(2001, 0, 1, 0, 0, i)).toISOString()}::timestamptz where entity_id = ${row.id}`);
  }
}

async function entityIds(order: AuditOrder, extra: { offset?: number; limit?: number } = {}): Promise<string[]> {
  return (await log.query({ tenantId: T1, limit: extra.limit ?? 50, order, ...(extra.offset !== undefined ? { offset: extra.offset } : {}) })).rows.map((r) => r.entityId ?? '');
}

describe('query offset and sort', () => {
  it('gives rows 21 to 30 by actor for offset 20, limit 10 and order actor', async () => {
    const actors = Array.from({ length: 30 }, (_, i) => `actor-${String(i).padStart(2, '0')}`);
    const shuffled = actors.map((a, i) => ({ a, key: (i * 7) % 30 })).sort((x, y) => x.key - y.key);
    await seed(shuffled.map(({ a }) => ({ actor: a, action: 'x.y', id: a })));
    expect(await entityIds('actor', { offset: 20, limit: 10 })).toEqual(actors.slice(20, 30));
    expect(await entityIds('-actor', { offset: 0, limit: 3 })).toEqual(['actor-29', 'actor-28', 'actor-27']);
  });

  it('sorts by actor and action in both directions, then by time', async () => {
    await seed([
      { actor: 'bob', action: 'b.two', id: 'r0' },
      { actor: 'ann', action: 'a.one', id: 'r1' },
      { actor: 'bob', action: 'a.one', id: 'r2' },
      { actor: 'ann', action: 'c.three', id: 'r3' },
    ]);
    expect(await entityIds('actor')).toEqual(['r1', 'r3', 'r0', 'r2']);
    expect(await entityIds('-actor')).toEqual(['r2', 'r0', 'r3', 'r1']);
    expect(await entityIds('action')).toEqual(['r1', 'r2', 'r0', 'r3']);
    expect(await entityIds('-action')).toEqual(['r3', 'r0', 'r2', 'r1']);
    expect(await entityIds('at')).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(await entityIds('-at')).toEqual(['r3', 'r2', 'r1', 'r0']);
    expect(await entityIds('desc', { offset: 1, limit: 2 })).toEqual(['r2', 'r1']);
  });

  it('pages by action with the cursor without a gap or a repeat', async () => {
    await seed(Array.from({ length: 7 }, (_, i) => ({ actor: 'ann', action: `act.${i % 3}`, id: `e${i}` })));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await log.query({ tenantId: T1, limit: 2, order: '-action', cursor });
      seen.push(...page.rows.map((r) => r.entityId ?? ''));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(['e5', 'e2', 'e4', 'e1', 'e6', 'e3', 'e0']);
  });

  it('refuses a cursor of another order', async () => {
    await seed([
      { actor: 'ann', action: 'a', id: 'r0' },
      { actor: 'bob', action: 'b', id: 'r1' },
    ]);
    const byActor = (await log.query({ tenantId: T1, limit: 1, order: 'actor' })).nextCursor;
    const byTime = (await log.query({ tenantId: T1, limit: 1 })).nextCursor;
    await expect(log.query({ tenantId: T1, limit: 1, order: 'action', cursor: byActor })).rejects.toMatchObject({ code: 'audit.query.cursor' });
    await expect(log.query({ tenantId: T1, limit: 1, order: 'actor', cursor: byTime })).rejects.toMatchObject({ code: 'audit.query.cursor' });
    await expect(log.query({ tenantId: T1, limit: 1, cursor: byActor })).rejects.toMatchObject({ code: 'audit.query.cursor' });
  });

  it('refuses a bad offset, an offset with a cursor and an unknown order', async () => {
    await seed([
      { actor: 'ann', action: 'a', id: 'r0' },
      { actor: 'bob', action: 'b', id: 'r1' },
    ]);
    const cursor = (await log.query({ tenantId: T1, limit: 1 })).nextCursor;
    await expect(log.query({ tenantId: T1, limit: 1, offset: -1 })).rejects.toMatchObject({ code: 'audit.query.offset' });
    await expect(log.query({ tenantId: T1, limit: 1, offset: 1.5 })).rejects.toMatchObject({ code: 'audit.query.offset' });
    await expect(log.query({ tenantId: T1, limit: 1, offset: 1, cursor })).rejects.toMatchObject({ code: 'audit.query.offset' });
    await expect(log.query({ tenantId: T1, limit: 1, order: '-up' as never })).rejects.toMatchObject({ code: 'audit.query.order' });
  });

  it('sorts by entity in both directions with a row of no entity first ascending', async () => {
    await seed([
      { actor: 'ann', action: 'a', id: 'r0', entity: 'user' },
      { actor: 'ann', action: 'a', id: 'r1', entity: null },
      { actor: 'ann', action: 'a', id: 'r2', entity: 'domain' },
      { actor: 'ann', action: 'a', id: 'r3', entity: 'user' },
    ]);
    expect(await entityIds('entity')).toEqual(['r1', 'r2', 'r0', 'r3']);
    expect(await entityIds('-entity')).toEqual(['r3', 'r0', 'r2', 'r1']);
  });

  it('pages by entity with the cursor across a row of no entity without a gap or a repeat', async () => {
    await seed(Array.from({ length: 7 }, (_, i) => ({ actor: 'ann', action: 'a', id: `e${i}`, entity: i % 3 === 0 ? null : `kind.${i % 3}` })));
    for (const [order, expected] of [
      ['entity', ['e0', 'e3', 'e6', 'e1', 'e4', 'e2', 'e5']],
      ['-entity', ['e5', 'e2', 'e4', 'e1', 'e6', 'e3', 'e0']],
    ] as const) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await log.query({ tenantId: T1, limit: 2, order, cursor });
        seen.push(...page.rows.map((r) => r.entityId ?? ''));
        cursor = page.nextCursor;
      } while (cursor !== null);
      expect(seen).toEqual(expected);
    }
  });

  it('exports in the order of the query', async () => {
    await seed([
      { actor: 'bob', action: 'a', id: 'r0' },
      { actor: 'ann', action: 'b', id: 'r1' },
    ]);
    const lines = (await log.exportCsv({ tenantId: T1, order: 'actor' })).split('\r\n');
    expect(lines[1]).toContain(',ann,');
    expect(lines[2]).toContain(',bob,');
  });
});

describe('count', () => {
  it('counts the rows of the tenant that match the filters and q', async () => {
    await seed([
      { actor: 'ann', action: 'a.one', id: 'r0' },
      { actor: 'bob', action: 'a.one', id: 'r1' },
      { actor: 'bob', action: 'b.two', id: 'r2' },
    ]);
    await log.record(input({ tenantId: T2, actor: { ...ann, tenantId: T2 } }));
    expect(await log.count({ tenantId: T1 })).toBe(3);
    expect(await log.count({ tenantId: T1, actor: 'bob' })).toBe(2);
    expect(await log.count({ tenantId: T1, action: 'a.one', q: 'R1' })).toBe(1);
    expect(await log.count({ tenantId: T1, from: new Date(Date.UTC(2001, 0, 1, 0, 0, 1)) })).toBe(2);
    expect(await log.count({ tenantId: T2 })).toBe(1);
  });
});

describe('distinct', () => {
  beforeEach(async () => {
    await log.record(input({ action: 'b.two', actor: { ...ann, userId: 'Bob' } }));
    await log.record(input({ action: 'a.one' }));
    await log.record(input({ action: 'a.one', entity: 'user' }));
    await log.record(input({ action: 'jobs.sweep', entity: null, entityId: null }));
    await log.record(input({ action: 'c.other', tenantId: T2, actor: { ...ann, tenantId: T2 } }));
  });

  it('lists each value of the tenant once, in order', async () => {
    expect(await log.distinct('action', { tenantId: T1 })).toEqual(['a.one', 'b.two', 'jobs.sweep']);
    expect(await log.distinct('actor', { tenantId: T1 })).toEqual(['Bob', 'user-ann']);
    expect(await log.distinct('entity', { tenantId: T1 })).toEqual(['note', 'user']);
    expect(await log.distinct('tenantId', { tenantId: T1 })).toEqual([T1]);
  });

  it('keeps the values that hold q in any case, and takes a limit', async () => {
    expect(await log.distinct('action', { tenantId: T1, q: 'ONE' })).toEqual(['a.one']);
    expect(await log.distinct('actor', { tenantId: T1, q: 'bo' })).toEqual(['Bob']);
    expect(await log.distinct('action', { tenantId: T1, limit: 2 })).toEqual(['a.one', 'b.two']);
    expect(await log.distinct('action', { tenantId: T1, q: '%' })).toEqual([]);
  });

  it('reads every tenant only for tenantId null', async () => {
    await log.record(input({ tenantId: SYSTEM_TENANT_ID, actor: Actor.system('sweeper'), entity: null, entityId: null }));
    expect(await log.distinct('tenantId', { tenantId: null })).toEqual([SYSTEM_TENANT_ID, T1, T2]);
    expect(await log.distinct('action', { tenantId: null, q: 'other' })).toEqual(['c.other']);
  });

  it('refuses an unknown field, a bad limit, a missing tenant and a bad tenant id', async () => {
    await expect(log.distinct('reason' as never, { tenantId: T1 })).rejects.toMatchObject({ code: 'audit.distinct.field' });
    await expect(log.distinct('action', { tenantId: T1, limit: 51 })).rejects.toMatchObject({ code: 'audit.query.limit' });
    await expect(log.distinct('action', {} as never)).rejects.toMatchObject({ code: 'db.tenant.missing' });
    await expect(log.distinct('action', { tenantId: 'nope' })).rejects.toMatchObject({ code: 'db.tenant.invalid' });
  });
});

describe('a row without an entity', () => {
  it('stores null for a missing entity and entity id and reads the row back', async () => {
    const entry = await log.record({ actor: Actor.system('sweeper'), action: 'jobs.sweep', before: null, after: { removed: 3 }, tenantId: SYSTEM_TENANT_ID });
    expect(entry).toMatchObject({ entity: null, entityId: null });
    const [row] = (await log.query({ tenantId: SYSTEM_TENANT_ID, limit: 5 })).rows;
    expect(row).toMatchObject({ id: entry.id, action: 'jobs.sweep', entity: null, entityId: null, after: { removed: 3 } });
    const csv = await log.exportCsv({ tenantId: SYSTEM_TENANT_ID });
    expect(csv.split('\r\n')[1]).toContain(',jobs.sweep,,,');
  });

  it('stores an entity without an entity id', async () => {
    expect(await log.record(input({ entity: 'settings', entityId: undefined }))).toMatchObject({ entity: 'settings', entityId: null });
  });

  it('still refuses an empty entity or entity id', async () => {
    await expect(log.record(input({ entity: '' }))).rejects.toMatchObject({ code: 'audit.record.invalid' });
    await expect(log.record(input({ entityId: '' }))).rejects.toMatchObject({ code: 'audit.record.invalid' });
  });
});
