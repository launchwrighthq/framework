// A kind with `keepOpen`: the approval runs `apply` and keeps the request open until `close`.
import { auditLog, AuditService } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { BootError, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalService, approvalsPermissions, AUDIT_ENTITY, defineApprovalKind, requests } from '../../../src/index.mts';
import { broadcastPermissions, effects, openBot, TENANT_A } from '../../support/kinds.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };
const author: Actor = { userId: 'author', tenantId: TENANT_A, via: 'session' };
const reviewer: Actor = { userId: 'rev1', tenantId: TENANT_A, via: 'session' };

let db: Db;
let rbac: RbacStore;
let audit: AuditService;
let approvals: ApprovalService;
let emitted: Array<{ name: string; state: string }>;

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles, auditLog, requests, effects]);
  rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, approvalsPermissions, broadcastPermissions]));
  audit = new AuditService(db);
  emitted = [];
  approvals = new ApprovalService({ db, rbac, audit, events: { emit: async (event, payload) => void emitted.push({ name: event.name, state: (payload as { state: string }).state }) } });
  approvals.register(openBot);
  const role = await rbac.createRole(SYSTEM, { slug: 'reviewer', label: 'Reviewer' });
  await rbac.grant(SYSTEM, role.id, ['approvals.read', 'approvals.review', 'broadcasts.approve']);
  await rbac.assign(SYSTEM, 'rev1', role.id);
});

afterEach(async () => {
  await db.close();
});

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('ApprovalService.review of a keepOpen kind', () => {
  it('runs apply and keeps the approved request pending with its reviewer', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    const after = await approvals.review(filed.id, 'approve', reviewer, 'fine');
    expect([after.state, after.reviewedBy, after.reason, after.decidedAt]).toEqual(['pending', 'rev1', 'fine', null]);
    expect((await db.select().from(effects)).map((r) => r.note)).toEqual(['approved b1']);
    expect(emitted.map((e) => e.name)).toEqual(['approvals.request_created']);
  });

  it('refuses a second approval of the approved open request', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    await approvals.review(filed.id, 'approve', reviewer);
    const err = await failure(approvals.review(filed.id, 'approve', reviewer, 'late'));
    expect(err instanceof LaunchwrightError && err.code).toBe('approvals.held.conflict');
  });

  it('rejects an approved open request with the reject hook of the kind', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    await approvals.review(filed.id, 'approve', reviewer, 'fine');
    const after = await approvals.review(filed.id, 'reject', reviewer, 'the name is taken');
    expect([after.state, after.reviewedBy, after.reason, after.decidedAt instanceof Date]).toEqual(['rejected', 'rev1', 'the name is taken', true]);
    expect((await db.select().from(effects)).map((r) => r.note).sort()).toEqual(['approved b1', 'rejected b1']);
    expect(emitted.at(-1)).toEqual({ name: 'approvals.request_rejected', state: 'rejected' });
    expect(await approvals.close('bots.open', 'b1', SYSTEM)).toBeUndefined();
    expect((await approvals.request(openBot, { bot: 'b1' }, author)).state).toBe('pending');
  });

  it('keeps the approval when the reject hook refuses', async () => {
    const live = defineApprovalKind({
      kind: 'bots.live',
      schema: z.object({ bot: z.string() }),
      permission: 'broadcasts.approve',
      subject: (p) => p.bot,
      keepOpen: true,
      apply: () => undefined,
      reject: () => Promise.reject(new LaunchwrightError('bots.moved', 'The bot is live.')),
    });
    approvals.register(live);
    const filed = await approvals.request(live, { bot: 'b2' }, author);
    await approvals.review(filed.id, 'approve', reviewer);
    expect(await failure(approvals.review(filed.id, 'reject', reviewer))).toMatchObject({ code: 'bots.moved' });
    expect(await approvals.get(reviewer, filed.id)).toMatchObject({ state: 'pending', reviewedBy: 'rev1' });
  });

  it('refuses a rejection by a reviewer who saw the request before its approval', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    await approvals.review(filed.id, 'approve', reviewer);
    expect(await failure(approvals.review(filed.id, 'reject', reviewer, 'late', { reviewedBy: null }))).toMatchObject({ code: 'approvals.held.conflict' });
    expect((await db.select().from(effects)).map((r) => r.note)).toEqual(['approved b1']);
    expect((await approvals.review(filed.id, 'reject', reviewer, 'seen', { reviewedBy: 'rev1' })).state).toBe('rejected');
  });

  it('refuses a rejection when an approval commits between its read and its write', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    let armed = true;
    class Racing extends ApprovalService {
      protected override async authorize(...args: Parameters<ApprovalService['authorize']>): Promise<void> {
        await super.authorize(...args);
        if (!armed) return;
        armed = false;
        await approvals.review(filed.id, 'approve', reviewer);
      }
    }
    const racing = new Racing({ db, rbac, audit });
    racing.register(openBot);
    expect(await failure(racing.review(filed.id, 'reject', reviewer))).toMatchObject({ code: 'approvals.held.conflict' });
    expect(await approvals.get(reviewer, filed.id)).toMatchObject({ state: 'pending', reviewedBy: 'rev1' });
  });

  it('keeps the approval of a kind that has no reject hook to take it back', async () => {
    const plain = defineApprovalKind({ kind: 'bots.plain', schema: z.object({ bot: z.string() }), permission: 'broadcasts.approve', subject: (p) => p.bot, keepOpen: true, apply: () => undefined });
    approvals.register(plain);
    const filed = await approvals.request(plain, { bot: 'b3' }, author);
    await approvals.review(filed.id, 'approve', reviewer);
    expect(await failure(approvals.review(filed.id, 'reject', reviewer))).toMatchObject({ code: 'approvals.reject.capability' });
    const open = await approvals.request(plain, { bot: 'b4' }, author);
    expect((await approvals.review(open.id, 'reject', reviewer)).state).toBe('rejected');
  });

  it('keeps a second request of the same subject refused while the approved one is open', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    await approvals.review(filed.id, 'approve', reviewer);
    const err = await failure(approvals.request(openBot, { bot: 'b1' }, author));
    expect(err instanceof LaunchwrightError && err.code).toBe('approvals.request.open');
  });
});

describe('ApprovalService.close', () => {
  it('moves the approved open request to approved, with an audit row and the approved event', async () => {
    const filed = await approvals.request(openBot, { bot: 'b1' }, author);
    await approvals.review(filed.id, 'approve', reviewer);
    const closed = await db.transaction((tx) => approvals.close('bots.open', 'b1', SYSTEM, { tx }));
    expect([closed?.id, closed?.state, closed?.reviewedBy]).toEqual([filed.id, 'approved', 'rev1']);
    expect(emitted.at(-1)).toEqual({ name: 'approvals.request_approved', state: 'approved' });
    const page = await audit.query({ tenantId: TENANT_A, entity: AUDIT_ENTITY, entityId: filed.id, limit: 10 });
    expect(page.rows.map((r) => r.action).reverse()).toEqual(['approvals.request', 'approvals.approve', 'approvals.close']);
  });

  it('closes nothing while the request waits for its review', async () => {
    await approvals.request(openBot, { bot: 'b1' }, author);
    expect(await approvals.close('bots.open', 'b1', SYSTEM)).toBeUndefined();
    expect((await approvals.list(reviewer, { state: 'pending' })).length).toBe(1);
  });
});

describe('defineApprovalKind with keepOpen', () => {
  it('refuses keepOpen on a kind without a subject', () => {
    const define = () => defineApprovalKind({ kind: 'bots.nosubject', schema: z.object({}), permission: 'broadcasts.approve', keepOpen: true, apply: () => undefined });
    expect(define).toThrow(BootError);
  });
});
