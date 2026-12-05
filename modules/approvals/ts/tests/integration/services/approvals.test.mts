// The compare-and-set on Postgres, where two transactions really overlap. PGlite runs one
// transaction at a time, so this case runs on the test Postgres of lw test.
import type { AuditLog, AuditRecordInput } from '@launchwrighthq/audit';
import { createDb, type Db } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { z } from '@launchwrighthq/kernel';
import type { RbacService } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ApprovalService, defineApprovalKind, requests } from '../../../src/index.mts';
import { TENANT_A } from '../../support/kinds.mts';

const worker = await committedDb({ tables: [requests] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

describe('approvals race on Postgres', () => {
  it('gives one winner for two concurrent approvals, and applies once', async () => {
    // A pool: the two reviews run on two connections.
    const db = await createDb({ driver: 'pg', url: worker.url });
    open.push(db);

    let applies = 0;
    const kind = defineApprovalKind({
      kind: 'broadcasts.send',
      schema: z.object({ text: z.string() }),
      permission: 'broadcasts.approve',
      async apply(_payload, ctx) {
        // Hold the row lock long enough that the other reviewer's update waits on it.
        await ctx.db.execute(sql`select pg_sleep(0.2)`);
        applies += 1;
      },
    });
    const rbac = { can: async () => true } as unknown as RbacService;
    const audited: AuditRecordInput[] = [];
    const audit = {
      record: async (input: AuditRecordInput) => {
        audited.push(input);
        return {} as never;
      },
    } as unknown as AuditLog;
    const approvals = new ApprovalService({ db, rbac, audit });
    approvals.register(kind);

    const created = await approvals.request('broadcasts.send', { text: 'race' }, { userId: 'author', tenantId: TENANT_A });
    const results = await Promise.allSettled([
      approvals.review(created.id, 'approve', { userId: 'rev1', tenantId: TENANT_A }),
      approvals.review(created.id, 'approve', { userId: 'rev2', tenantId: TENANT_A }),
    ]);
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]?.reason).toMatchObject({ code: 'approvals.transition.conflict', context: { state: 'approved' } });
    expect(applies).toBe(1);
    expect(audited.map((a) => a.action)).toEqual(['approvals.request', 'approvals.approve']);
  });
});
