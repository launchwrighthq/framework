// The organisation side of a kind: one pending request per subject, the reviewer's input, the
// reject and withdraw hooks in the transaction of the change, and the review detail.
import { auditLog, AuditService } from '@launchwrighthq/audit';
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { z } from '@launchwrighthq/kernel';
import { type Actor, createPermissionRegistry, definePermissions, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalService, approvalsPermissions, AUDIT_ENTITY, defineApprovalKind, requests } from '../../../src/index.mts';
import { effects, sendBroadcast, TENANT_A } from '../../support/kinds.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };
const actor = (userId: string): Actor => ({ userId, tenantId: TENANT_A, via: 'session' });

/** A payout of an organisation: the reviewer gives a reference, a rejection and a withdraw each write a note. */
const payout = defineApprovalKind({
  kind: 'orgs.payout',
  schema: z.object({ orgId: z.string(), amount: z.number().int() }),
  permission: 'orgs.settle',
  orgLeaf: 'money.write',
  org: (p) => p.orgId,
  subject: (p) => p.orgId,
  input: z.object({ ref: z.string().min(3) }),
  async apply(payload, ctx) {
    const { ref } = ctx.input as { ref: string };
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: `paid ${payload.amount} ${ref}` });
  },
  async reject(payload, ctx) {
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: `returned ${payload.amount}` });
  },
  async withdraw(payload, ctx) {
    await scopedQuery(ctx.db, effects, tenantScope(ctx.tenantId)).insert({ note: `withdrawn ${payload.amount} by ${ctx.actor.userId}` });
  },
  load: (payload, ctx) => Promise.resolve({ amount: payload.amount, state: ctx.request.state }),
});

let db: Db;
let audit: AuditService;
let approvals: ApprovalService;

const notes = async (): Promise<string[]> => (await scopedQuery(db, effects, tenantScope(TENANT_A)).select()).map((r) => r.note);

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles, auditLog, requests, effects]);
  const registry = createPermissionRegistry([rbacPermissions, approvalsPermissions, definePermissions('orgs', ['settle']), definePermissions('broadcasts', ['approve'])]);
  const rbac = new RbacStore(db, registry);
  audit = new AuditService(db);
  approvals = new ApprovalService({ db, rbac, audit });
  approvals.register(payout);
  approvals.register(sendBroadcast);
  const reviewer = await rbac.createRole(SYSTEM, { slug: 'reviewer', label: 'Reviewer' });
  await rbac.grant(SYSTEM, reviewer.id, ['approvals.read', 'approvals.review', 'orgs.settle']);
  await rbac.assign(SYSTEM, 'rev', reviewer.id);
});

afterEach(async () => {
  await db.close();
});

describe('defineApprovalKind with an organisation', () => {
  it('refuses an organisation leaf without org() or of a bad form', () => {
    const base = { kind: 'orgs.thing', schema: z.object({}), permission: 'orgs.settle', apply: () => undefined };
    expect(() => defineApprovalKind({ ...base, orgLeaf: 'money.write' })).toThrow(expect.objectContaining({ code: 'approvals.kind.org' }));
    expect(() => defineApprovalKind({ ...base, orgLeaf: 'money', org: () => 'o' })).toThrow(expect.objectContaining({ code: 'approvals.kind.org' }));
    expect(defineApprovalKind({ ...base, orgLeaf: 'money.write', org: () => 'o' })).toMatchObject({ orgLeaf: 'money.write' });
  });
});

describe('ApprovalService: organisation and subject', () => {
  it('stores the organisation and the subject, and refuses a second pending request of the subject', async () => {
    const first = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    expect(first).toMatchObject({ orgId: 'org-1', subject: 'org-1', state: 'pending' });
    await expect(approvals.request(payout, { orgId: 'org-1', amount: 700 }, actor('member'))).rejects.toMatchObject({ code: 'approvals.request.open', context: { subject: 'org-1' } });
    await approvals.request(payout, { orgId: 'org-2', amount: 700 }, actor('member'));
    await approvals.review(first.id, 'reject', actor('rev'), 'wrong wallet');
    const again = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    expect(again.state).toBe('pending');
    expect((await approvals.list(actor('rev'), { orgId: 'org-1' })).map((r) => r.id)).toEqual([again.id, first.id]);
    expect(await approvals.count(actor('rev'), { subject: 'org-2' })).toBe(1);
  });

  it('shows a request to another person of its organisation only', async () => {
    const req = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    expect(await approvals.get(actor('colleague'), req.id)).toBeUndefined();
    expect((await approvals.get(actor('colleague'), req.id, { org: 'org-1' }))?.id).toBe(req.id);
    expect(await approvals.get(actor('rev'), req.id, { org: 'org-2' })).toBeUndefined();
  });

  it('keeps the subject of a kind without subject() empty, so no limit applies', async () => {
    const a = await approvals.request(sendBroadcast, { text: 'one' }, actor('member'));
    const b = await approvals.request(sendBroadcast, { text: 'one' }, actor('member'));
    expect([a.subject, b.subject, a.orgId]).toEqual([null, null, null]);
  });
});

describe('ApprovalService: reviewer input and the reject hook', () => {
  it('passes the parsed input to apply and refuses an approval without a valid input', async () => {
    const req = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    await expect(approvals.review(req.id, 'approve', actor('rev'))).rejects.toMatchObject({ code: 'approvals.input.invalid' });
    await expect(approvals.review(req.id, 'approve', actor('rev'), undefined, { input: { ref: 'x' } })).rejects.toMatchObject({ code: 'approvals.input.invalid' });
    expect((await approvals.get(actor('rev'), req.id))?.state).toBe('pending');
    const done = await approvals.review(req.id, 'approve', actor('rev'), 'sent', { input: { ref: 'tx-42' } });
    expect(done.state).toBe('approved');
    expect(await notes()).toEqual(['paid 500 tx-42']);
  });

  it('runs the reject hook once, in the transaction of the rejection', async () => {
    const req = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    await approvals.review(req.id, 'reject', actor('rev'), 'no');
    await expect(approvals.review(req.id, 'reject', actor('rev'), 'no')).rejects.toMatchObject({ code: 'approvals.transition.conflict' });
    expect(await notes()).toEqual(['returned 500']);
  });
});

describe('ApprovalService: withdraw', () => {
  it('lets another person of the organisation withdraw and runs the hook', async () => {
    const req = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    await expect(approvals.withdraw(req.id, actor('colleague'), { org: 'org-2' })).rejects.toMatchObject({ code: 'approvals.request.not-found' });
    const out = await approvals.withdraw(req.id, actor('colleague'), { org: 'org-1' });
    expect(out.state).toBe('cancelled');
    expect(await notes()).toEqual(['withdrawn 500 by colleague']);
    await expect(approvals.withdraw(req.id, actor('colleague'), { org: 'org-1' })).rejects.toMatchObject({ code: 'approvals.transition.conflict' });
    const page = await audit.query({ tenantId: TENANT_A, entity: AUDIT_ENTITY, entityId: req.id, limit: 10 });
    expect(page.rows.map((r) => r.action).reverse()).toEqual(['approvals.request', 'approvals.withdraw']);
  });

  it('refuses to withdraw a kind without withdraw()', async () => {
    const req = await approvals.request(sendBroadcast, { text: 'x' }, actor('member'));
    await expect(approvals.withdraw(req.id, actor('member'))).rejects.toMatchObject({ code: 'approvals.withdraw.unsupported' });
  });
});

describe('ApprovalService: load', () => {
  it('gives the detail of the kind, or null for a kind without load()', async () => {
    const req = await approvals.request(payout, { orgId: 'org-1', amount: 500 }, actor('member'));
    expect(await approvals.load(req)).toEqual({ amount: 500, state: 'pending' });
    const other = await approvals.request(sendBroadcast, { text: 'x' }, actor('member'));
    expect(await approvals.load(other)).toBeNull();
  });
});
