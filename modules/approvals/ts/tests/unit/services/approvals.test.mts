import { type AuditEntry, auditLog, type AuditRecordInput, AuditService } from '@launchwrighthq/audit';
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalService, approvalsConfig, approvalsPermissions, AUDIT_ENTITY, defineApprovalKind, requests } from '../../../src/index.mts';
import { broadcastPermissions, control, effects, sendBroadcast, TENANT_A, TENANT_B } from '../../support/kinds.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };
const SYSTEM_B: Actor = { userId: 'system', tenantId: TENANT_B, via: 'system' };

let db: Db;
let rbac: RbacStore;
let audit: AuditService;
let approvals: ApprovalService;

function actor(userId: string, tenantId = TENANT_A): Actor {
  return { userId, tenantId, via: 'session' };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

async function effectNotes(tenantId = TENANT_A): Promise<string[]> {
  return (await scopedQuery(db, effects, tenantScope(tenantId)).select()).map((r) => r.note);
}

async function auditActions(entityId: string, tenantId = TENANT_A): Promise<string[]> {
  const page = await audit.query({ tenantId, entity: AUDIT_ENTITY, entityId, limit: 50 });
  return page.rows.map((r) => r.action).reverse();
}

beforeEach(async () => {
  control.applies = 0;
  control.failures = 0;
  db = await createTestDb([roles, rolePermissions, userRoles, auditLog, requests, effects]);
  const registry = createPermissionRegistry([rbacPermissions, approvalsPermissions, broadcastPermissions]);
  rbac = new RbacStore(db, registry);
  audit = new AuditService(db);
  approvals = new ApprovalService({ db, rbac, audit });
  approvals.register(sendBroadcast);

  const reviewer = await rbac.createRole(SYSTEM, { slug: 'reviewer', label: 'Reviewer' });
  await rbac.grant(SYSTEM, reviewer.id, ['approvals.read', 'approvals.review', 'broadcasts.approve']);
  const reader = await rbac.createRole(SYSTEM, { slug: 'reader', label: 'Reader' });
  await rbac.grant(SYSTEM, reader.id, ['approvals.read', 'approvals.review']);
  for (const user of ['rev1', 'rev2', 'author']) await rbac.assign(SYSTEM, user, reviewer.id);
  await rbac.assign(SYSTEM, 'reader', reader.id);
});

afterEach(async () => {
  await db.close();
});

describe('ApprovalService: request', () => {
  it('stores a pending request in the tenant of the actor and audits it', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'hello' }, actor('author'));
    expect(created).toMatchObject({ tenantId: TENANT_A, kind: 'broadcasts.send', payload: { text: 'hello' }, state: 'pending', requestedBy: 'author', reviewedBy: null });
    expect(await approvals.get(actor('rev1'), created.id)).toMatchObject({ id: created.id, state: 'pending' });
    expect(await approvals.get(SYSTEM_B, created.id)).toBeUndefined();
    expect(await auditActions(created.id)).toEqual(['approvals.request']);
  });

  it('accepts the kind object in place of its name', async () => {
    const created = await approvals.request(sendBroadcast, { text: 'typed' }, actor('author'));
    expect(created.payload.text).toBe('typed');
  });

  it('refuses a payload that does not match the schema', async () => {
    const error = await failure(approvals.request('broadcasts.send', { text: '' }, actor('author')));
    expect(error).toMatchObject({ code: 'approvals.payload.invalid', context: { kind: 'broadcasts.send' } });
    expect(await approvals.pendingCount(actor('rev1'))).toBe(0);
  });

  it('refuses an unknown kind and an unregistered kind object', async () => {
    expect(await failure(approvals.request('nope.kind', {}, actor('author')))).toMatchObject({ code: 'approvals.kind.unknown' });
    const other = defineApprovalKind({ kind: 'other.kind', schema: z.object({}), permission: 'broadcasts.approve', apply: () => undefined });
    expect(await failure(approvals.request(other, {}, actor('author')))).toMatchObject({ code: 'approvals.kind.unknown' });
  });

  it('refuses a payload without a JSON form', async () => {
    const error = await failure(approvals.request('broadcasts.send', { text: 'x', n: 1n } as unknown as { text: string }, actor('author')));
    expect(error).toMatchObject({ code: 'approvals.payload.json' });
  });
});

describe('ApprovalService: review', () => {
  it('approves, runs apply in the transaction, and audits the change', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'go' }, actor('author'));
    const approved = await approvals.review(created.id, 'approve', actor('rev1'), 'looks fine');
    expect(approved).toMatchObject({ state: 'approved', reviewedBy: 'rev1', reason: 'looks fine', lastError: null });
    expect(approved.decidedAt).toBeInstanceOf(Date);
    expect(control.applies).toBe(1);
    expect(await effectNotes()).toEqual(['go']);
    expect(await auditActions(created.id)).toEqual(['approvals.request', 'approvals.approve']);
    const page = await audit.query({ tenantId: TENANT_A, entity: AUDIT_ENTITY, action: 'approvals.approve', limit: 1 });
    expect(page.rows[0]).toMatchObject({ actorId: 'rev1', before: { state: 'pending' }, after: { state: 'approved', reviewedBy: 'rev1' }, meta: { kind: 'broadcasts.send' } });
  });

  it('stamps decidedAt and lastErrorAt from the injected clock', async () => {
    const clock = fakeClock('2026-03-04T05:06:07Z');
    const timed = new ApprovalService({ db, rbac, audit, clock });
    timed.register(sendBroadcast);
    const failed = await timed.request('broadcasts.send', { text: 'clocked' }, actor('author'));
    control.failures = 1;
    await failure(timed.review(failed.id, 'approve', actor('rev1')));
    expect((await timed.get(actor('rev1'), failed.id))?.lastErrorAt).toEqual(clock.date());
    await clock.advance(1_000);
    const rejected = await timed.review(failed.id, 'reject', actor('rev1'));
    expect(rejected.decidedAt).toEqual(clock.date());
  });

  it('rejects with a reason and does not apply', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'no' }, actor('author'));
    const rejected = await approvals.review(created.id, 'reject', actor('rev1'), 'off brand');
    expect(rejected).toMatchObject({ state: 'rejected', reviewedBy: 'rev1', reason: 'off brand' });
    expect(control.applies).toBe(0);
    expect(await effectNotes()).toEqual([]);
    expect(await auditActions(created.id)).toEqual(['approvals.request', 'approvals.reject']);
  });

  it('keeps the request pending and stores the error when apply fails, then approves on retry', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'retry' }, actor('author'));
    control.failures = 1;
    const error = await failure(approvals.review(created.id, 'approve', actor('rev1')));
    expect(error).toMatchObject({ code: 'approvals.apply.failed', context: { id: created.id, kind: 'broadcasts.send' } });
    expect((error as Error).cause).toBeInstanceOf(Error);

    const pending = await approvals.get(actor('rev1'), created.id);
    expect(pending).toMatchObject({ state: 'pending', reviewedBy: null, lastError: 'Error: the broadcast service is down' });
    expect(pending?.lastErrorAt).toBeInstanceOf(Date);
    expect(await effectNotes()).toEqual([]);
    expect(await auditActions(created.id)).toEqual(['approvals.request']);

    const approved = await approvals.review(created.id, 'approve', actor('rev2'));
    expect(approved).toMatchObject({ state: 'approved', reviewedBy: 'rev2', lastError: null, lastErrorAt: null });
    expect(await effectNotes()).toEqual(['retry']);
  });

  it('stores a sanitized summary of a failed apply and keeps the raw error only as the cause', async () => {
    const raw = 'cannot reach https://user:secret@host/x?token=abc#frag now';
    approvals.register(defineApprovalKind({ kind: 'leaky.call', schema: z.object({}), permission: 'broadcasts.approve', apply: () => Promise.reject(new TypeError(raw)) }));
    const created = await approvals.request('leaky.call', {}, actor('author'));
    const error = await failure(approvals.review(created.id, 'approve', actor('rev1')));
    expect(error).toMatchObject({ code: 'approvals.apply.failed' });
    expect((error as Error).cause).toMatchObject({ message: raw });
    for (const leak of ['secret', 'token=abc', 'user:', raw]) expect((error as Error).message).not.toContain(leak);

    const stored = (await approvals.get(actor('rev1'), created.id))?.lastError;
    expect(stored).toBe('TypeError: cannot reach https://***@host/x now');
  });

  it('starts the summary with the LaunchwrightError code and caps it at 300 characters', async () => {
    const long = `upstream said ${'x'.repeat(1000)}`;
    approvals.register(
      defineApprovalKind({
        kind: 'long.call',
        schema: z.object({}),
        permission: 'broadcasts.approve',
        apply: () => Promise.reject(new LaunchwrightError('upstream.failed', long)),
      }),
    );
    const created = await approvals.request('long.call', {}, actor('author'));
    await failure(approvals.review(created.id, 'approve', actor('rev1')));
    const stored = (await approvals.get(actor('rev1'), created.id))?.lastError ?? '';
    expect(stored.startsWith('upstream.failed: upstream said xxx')).toBe(true);
    expect(stored).toHaveLength(300);
  });

  it('needs the kind permission and approvals.review', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'x' }, actor('author'));
    expect(await failure(approvals.review(created.id, 'approve', actor('reader')))).toMatchObject({
      code: 'approvals.denied',
      context: { permission: 'broadcasts.approve' },
    });
    expect(await failure(approvals.review(created.id, 'reject', actor('nobody')))).toMatchObject({
      code: 'approvals.denied',
      context: { permission: 'approvals.review' },
    });
    expect((await approvals.get(actor('rev1'), created.id))?.state).toBe('pending');
  });

  it('refuses a review by the requester unless config allows it', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'mine' }, actor('author'));
    expect(await failure(approvals.review(created.id, 'approve', actor('author')))).toMatchObject({ code: 'approvals.review.self' });
    const relaxed = new ApprovalService({ db, rbac, audit }, approvalsConfig.parse({ allowSelfReview: true }));
    relaxed.register(sendBroadcast);
    expect(await relaxed.review(created.id, 'approve', actor('author'))).toMatchObject({ state: 'approved' });
  });

  it('refuses a second review of a decided request', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'once' }, actor('author'));
    await approvals.review(created.id, 'reject', actor('rev1'));
    expect(await failure(approvals.review(created.id, 'approve', actor('rev2')))).toMatchObject({
      code: 'approvals.transition.conflict',
      context: { from: 'pending', to: 'approved', state: 'rejected' },
    });
    expect(control.applies).toBe(0);
  });

  it('cannot see or review a request of another tenant', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'a' }, actor('author'));
    expect(await failure(approvals.review(created.id, 'approve', actor('rev1', TENANT_B)))).toMatchObject({ code: 'approvals.request.not-found' });
    expect(await failure(approvals.review('not-a-uuid', 'approve', actor('rev1')))).toMatchObject({ code: 'approvals.request.not-found' });
  });

  it('refuses an unknown decision', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'a' }, actor('author'));
    expect(await failure(approvals.review(created.id, 'maybe' as 'approve', actor('rev1')))).toMatchObject({ code: 'approvals.review.decision' });
  });
});

describe('ApprovalService: two reviewers race', () => {
  it('gives one winner for two concurrent approvals, and applies once', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'race' }, actor('author'));
    const results = await Promise.allSettled([approvals.review(created.id, 'approve', actor('rev1')), approvals.review(created.id, 'approve', actor('rev2'))]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]?.reason).toMatchObject({ code: 'approvals.transition.conflict', context: { state: 'approved' } });
    expect(control.applies).toBe(1);
    expect(await effectNotes()).toEqual(['race']);
    expect(await auditActions(created.id)).toEqual(['approvals.request', 'approvals.approve']);
  });

  it('gives one winner for an approval and a rejection at the same time', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'race' }, actor('author'));
    const results = await Promise.allSettled([approvals.review(created.id, 'approve', actor('rev1')), approvals.review(created.id, 'reject', actor('rev2'))]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const final = await approvals.get(actor('rev1'), created.id);
    expect(control.applies).toBe(final?.state === 'approved' ? 1 : 0);
    expect((await auditActions(created.id)).length).toBe(2);
  });
});

describe('ApprovalService: cancel', () => {
  it('lets the requester cancel a pending request', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'c' }, actor('author'));
    const cancelled = await approvals.cancel(created.id, actor('author'));
    expect(cancelled).toMatchObject({ state: 'cancelled', reviewedBy: null });
    expect(await auditActions(created.id)).toEqual(['approvals.request', 'approvals.cancel']);
    expect(await failure(approvals.cancel(created.id, actor('author')))).toMatchObject({ code: 'approvals.transition.conflict' });
  });

  it('refuses a cancel by another user', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'c' }, actor('author'));
    expect(await failure(approvals.cancel(created.id, actor('rev1')))).toMatchObject({ code: 'approvals.cancel.denied' });
    expect((await approvals.get(actor('rev1'), created.id))?.state).toBe('pending');
  });
});

describe('ApprovalService: list and pendingCount', () => {
  const other = defineApprovalKind({ kind: 'landings.publish', schema: z.object({ slug: z.string() }), permission: 'broadcasts.approve', apply: () => undefined });

  it('filters by state, kinds and requester, newest first, in one tenant', async () => {
    approvals.register(other);
    const a = await approvals.request('broadcasts.send', { text: '1' }, actor('author'));
    const b = await approvals.request('landings.publish', { slug: 's' }, actor('author'));
    const c = await approvals.request('broadcasts.send', { text: '2' }, actor('rev2'));
    await approvals.request('broadcasts.send', { text: 'b' }, actor('author', TENANT_B));
    await approvals.review(a.id, 'reject', actor('rev1'));

    expect((await approvals.list(actor('rev1'))).map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    expect((await approvals.list(actor('rev1'), { state: 'pending' })).map((r) => r.id)).toEqual([c.id, b.id]);
    expect((await approvals.list(actor('rev1'), { kinds: ['landings.publish'] })).map((r) => r.id)).toEqual([b.id]);
    expect((await approvals.list(actor('rev1'), { requestedBy: 'rev2' })).map((r) => r.id)).toEqual([c.id]);
    expect((await approvals.list(actor('rev1'), { limit: 1, offset: 1 })).map((r) => r.id)).toEqual([b.id]);
    expect(await approvals.list(actor('rev1'), { kinds: [] })).toEqual([]);

    expect(await approvals.pendingCount(actor('rev1'))).toBe(2);
    expect(await approvals.pendingCount(actor('rev1'), ['broadcasts.send'])).toBe(1);
    expect(await approvals.pendingCount(actor('rev1'), [])).toBe(0);
    expect(await approvals.pendingCount(SYSTEM_B)).toBe(1);
  });

  it('shows a user without approvals.read only the requests they made', async () => {
    const own = await approvals.request('broadcasts.send', { text: 'mine' }, actor('plain'));
    const foreign = await approvals.request('broadcasts.send', { text: 'theirs' }, actor('author'));

    expect(await approvals.get(actor('plain'), own.id)).toMatchObject({ id: own.id });
    expect(await approvals.get(actor('plain'), foreign.id)).toBeUndefined();
    expect((await approvals.list(actor('plain'))).map((r) => r.id)).toEqual([own.id]);
    expect(await approvals.list(actor('plain'), { requestedBy: 'author' })).toEqual([]);
    expect((await approvals.list(actor('reader'))).map((r) => r.id)).toEqual([foreign.id, own.id]);
  });

  it('counts the rows that list gives for the same filter', async () => {
    approvals.register(other);
    const a = await approvals.request('broadcasts.send', { text: '1' }, actor('author'));
    await approvals.request('landings.publish', { slug: 's' }, actor('author'));
    await approvals.request('broadcasts.send', { text: '2' }, actor('plain'));
    await approvals.request('broadcasts.send', { text: 'b' }, actor('author', TENANT_B));
    await approvals.review(a.id, 'reject', actor('rev1'));

    expect(await approvals.count(actor('rev1'))).toBe(3);
    expect(await approvals.count(actor('rev1'), { state: 'pending' })).toBe(2);
    expect(await approvals.count(actor('rev1'), { kinds: ['landings.publish'] })).toBe(1);
    expect(await approvals.count(actor('rev1'), { requestedBy: 'plain' })).toBe(1);
    expect(await approvals.count(actor('rev1'), { kinds: [] })).toBe(0);
    expect(await approvals.count(actor('plain'))).toBe(1);
    expect(await approvals.count(SYSTEM_B)).toBe(1);
    expect(await failure(approvals.count(actor('rev1'), { state: 'done' as 'pending' }))).toMatchObject({ code: 'approvals.list.state' });
  });

  it('refuses pendingCount without approvals.read', async () => {
    await approvals.request('broadcasts.send', { text: 'x' }, actor('plain'));
    expect(await failure(approvals.pendingCount(actor('plain')))).toMatchObject({ code: 'approvals.forbidden', context: { permission: 'approvals.read' } });
  });

  it('counts by default only the kinds whose review permission the actor holds', async () => {
    await approvals.request('broadcasts.send', { text: 'x' }, actor('author'));
    expect(await approvals.pendingCount(actor('reader'))).toBe(0);
    expect(await approvals.pendingCount(actor('reader'), ['broadcasts.send'])).toBe(1);
    expect(await approvals.pendingCount(actor('rev1'))).toBe(1);
  });

  it('refuses a bad limit, offset or state', async () => {
    expect(await failure(approvals.list(actor('rev1'), { limit: 0 }))).toMatchObject({ code: 'db.page.invalid' });
    expect(await failure(approvals.list(actor('rev1'), { limit: 201 }))).toMatchObject({ code: 'db.page.invalid' });
    expect(await failure(approvals.list(actor('rev1'), { offset: -1 }))).toMatchObject({ code: 'approvals.list.offset' });
    expect(await failure(approvals.list(actor('rev1'), { state: 'done' as 'pending' }))).toMatchObject({ code: 'approvals.list.state' });
  });

  it('needs a tenant id that is a UUID', async () => {
    expect(await failure(approvals.pendingCount(actor('rev1', 'tenant-a')))).toMatchObject({ code: 'db.tenant.invalid' });
  });
});

/** An audit log whose `record` fails for the actions in `failOn`. */
class FailingAudit extends AuditService {
  readonly failOn = new Set<string>();

  override async record(input: AuditRecordInput, opts?: { db?: Db }): Promise<AuditEntry> {
    if (this.failOn.has(input.action)) throw new Error('the audit store is down');
    return super.record(input, opts);
  }
}

describe('ApprovalService: audit in the transaction of the change', () => {
  let failing: FailingAudit;
  let guarded: ApprovalService;

  beforeEach(() => {
    failing = new FailingAudit(db);
    guarded = new ApprovalService({ db, rbac, audit: failing });
    guarded.register(sendBroadcast);
  });

  it('stores no request when its audit row fails', async () => {
    failing.failOn.add('approvals.request');
    const error = await failure(guarded.request('broadcasts.send', { text: 'lost' }, actor('author')));
    expect(error).toMatchObject({ code: 'approvals.audit.failed' });
    expect(await guarded.count(actor('rev1'))).toBe(0);
  });

  it('rolls back the approval and its apply when the audit row fails', async () => {
    const created = await guarded.request('broadcasts.send', { text: 'held' }, actor('author'));
    failing.failOn.add('approvals.approve');
    const error = await failure(guarded.review(created.id, 'approve', actor('rev1')));
    expect(error).toMatchObject({ code: 'approvals.audit.failed' });
    expect(await guarded.get(actor('rev1'), created.id)).toMatchObject({ state: 'pending', reviewedBy: null, lastError: null });
    expect(await effectNotes()).toEqual([]);
    expect(await auditActions(created.id)).toEqual(['approvals.request']);
  });

  it('keeps the request pending when the audit row of a reject fails', async () => {
    const created = await guarded.request('broadcasts.send', { text: 'kept' }, actor('author'));
    failing.failOn.add('approvals.reject');
    expect(await failure(guarded.review(created.id, 'reject', actor('rev1')))).toMatchObject({ code: 'approvals.audit.failed' });
    expect(await guarded.get(actor('rev1'), created.id)).toMatchObject({ state: 'pending' });
  });

  it('keeps the request pending when the audit row of a cancel fails', async () => {
    const created = await guarded.request('broadcasts.send', { text: 'kept' }, actor('author'));
    failing.failOn.add('approvals.cancel');
    expect(await failure(guarded.cancel(created.id, actor('author')))).toMatchObject({ code: 'approvals.audit.failed' });
    expect(await guarded.get(actor('author'), created.id)).toMatchObject({ state: 'pending' });
  });
});

describe('ApprovalService in the transaction of a caller', () => {
  it('writes through approvals and audit in one transaction and leaves no row after a rollback', async () => {
    const rollback = new LaunchwrightError('test.rollback', 'The caller rolls its transaction back.');
    const error = await failure(
      db.transaction(async (tx) => {
        const created = await approvals.request('broadcasts.send', { text: 'joined' }, actor('author'), { tx });
        await audit.record({ actor: actor('author'), action: 'notes.write', entity: 'notes', entityId: created.id, before: null, after: { title: 'x' }, tenantId: TENANT_A }, { tx });
        throw rollback;
      }),
    );
    expect(error).toBe(rollback);
    expect(await approvals.count(actor('rev1'))).toBe(0);
    expect((await audit.query({ tenantId: TENANT_A, limit: 50 })).rows).toEqual([]);
  });

  it('commits a request and its audit row with the transaction of the caller', async () => {
    const created = await db.transaction((tx) => approvals.request('broadcasts.send', { text: 'kept' }, actor('author'), { tx }));
    expect(await approvals.count(actor('rev1'))).toBe(1);
    expect(await auditActions(created.id)).toEqual(['approvals.request']);
  });
});

describe('ApprovalService: events in the transaction of the change', () => {
  /** An emit that throws stands for an outbox write that fails in the transaction of the change. */
  function failingEvents(): ApprovalService {
    const service = new ApprovalService({
      db,
      rbac,
      audit,
      events: {
        emit: async () => {
          throw new Error('outbox write failed');
        },
      },
    });
    service.register(sendBroadcast);
    return service;
  }

  it('stores no request when its event write fails', async () => {
    expect(await failure(failingEvents().request('broadcasts.send', { text: 'lost' }, actor('author')))).toMatchObject({ message: 'outbox write failed' });
    expect(await approvals.count(actor('rev1'))).toBe(0);
  });

  it('keeps the request pending when the event write of a review or a cancel fails', async () => {
    const created = await approvals.request('broadcasts.send', { text: 'kept' }, actor('author'));
    const service = failingEvents();
    await failure(service.review(created.id, 'approve', actor('rev1')));
    await failure(service.review(created.id, 'reject', actor('rev1')));
    await failure(service.cancel(created.id, actor('author')));
    expect(await approvals.get(actor('rev1'), created.id)).toMatchObject({ state: 'pending', reviewedBy: null });
    expect(await effectNotes()).toEqual([]);
  });
});
