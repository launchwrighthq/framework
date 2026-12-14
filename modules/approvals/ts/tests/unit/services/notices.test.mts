// The staff notice of a new request: one notice per holder of the review leaf, recorded on the
// request in the transaction of the send, so a replay of the event sends nothing twice.
import { auditLog, AuditService } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import type { Logger } from '@launchwrighthq/kernel';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalService, approvalsPermissions, type NoticeChannel, type RequestNotice, RequestNotices, requests } from '../../../src/index.mts';
import { broadcastPermissions, effects, sendBroadcast, TENANT_A, TENANT_B } from '../../support/kinds.mts';

const SYSTEM: Actor = { userId: 'system', tenantId: TENANT_A, via: 'system' };
const member: Actor = { userId: 'member', tenantId: TENANT_A, via: 'session' };

/** A channel that records each send. A user in `failing` throws; a user in `unreachable` has no address. */
class RecordingChannel implements NoticeChannel {
  readonly sent: RequestNotice[] = [];
  readonly failing = new Set<string>();
  readonly unreachable = new Set<string>();
  constructor(readonly name: string) {}
  async send(n: RequestNotice): Promise<boolean> {
    if (this.failing.has(n.userId)) throw new Error(`the chat of ${n.userId} is down`);
    if (this.unreachable.has(n.userId)) return false;
    this.sent.push(n);
    return true;
  }
}

let db: Db;
let rbac: RbacStore;
let approvals: ApprovalService;
let notices: RequestNotices;
let errors: Array<{ m: string; f?: object }>;

const log = (): Logger => ({ debug: () => undefined, info: () => undefined, warn: () => undefined, error: (m, f) => void errors.push({ m, ...(f !== undefined ? { f } : {}) }), child: log });

async function holder(userId: string, tenantId = TENANT_A): Promise<void> {
  const role = await rbac.createRole({ ...SYSTEM, tenantId }, { slug: `reviewer-${userId}`, label: `Reviewer ${userId}`, tenantId });
  await rbac.grant({ ...SYSTEM, tenantId }, role.id, ['approvals.review', 'broadcasts.approve']);
  await rbac.assign({ ...SYSTEM, tenantId }, userId, role.id, tenantId);
}

const created = (id: string) => ({ requestId: id, tenantId: TENANT_A, kind: sendBroadcast.kind, requestedBy: member.userId });
const recorded = async (id: string): Promise<string[]> => (await db.select({ n: requests.noticesSent }).from(requests).where(eq(requests.id, id)))[0]?.n ?? [];

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles, auditLog, requests, effects]);
  rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, approvalsPermissions, broadcastPermissions]));
  approvals = new ApprovalService({ db, rbac, audit: new AuditService(db) });
  approvals.register(sendBroadcast);
  errors = [];
  notices = new RequestNotices({ db, kind: (name) => approvals.kinds().find((k) => k.kind === name), log: log() });
  await holder('rev-1');
  await holder('rev-2');
  await holder(member.userId);
  await holder('rev-other', TENANT_B);
});

afterEach(async () => {
  await db.close();
});

describe('RequestNotices', () => {
  it('sends one notice to each holder but the requester, and a replay sends nothing', async () => {
    const channel = new RecordingChannel('telegram');
    notices.use(channel);
    const req = await approvals.request(sendBroadcast, { text: 'hello' }, member);
    expect(await notices.send(created(req.id))).toEqual(['rev-1', 'rev-2']);
    expect(await notices.send(created(req.id))).toEqual([]);
    expect(channel.sent.map((n) => [n.userId, n.permission, n.requestId])).toEqual([
      ['rev-1', 'broadcasts.approve', req.id],
      ['rev-2', 'broadcasts.approve', req.id],
    ]);
    expect(await recorded(req.id)).toEqual(['rev-1', 'rev-2']);
  });

  it('keeps the notice record out of the request that the queue gives', async () => {
    notices.use(new RecordingChannel('telegram'));
    const req = await approvals.request(sendBroadcast, { text: 'hello' }, member);
    await notices.send(created(req.id));
    expect(Object.keys((await approvals.get(SYSTEM, req.id)) ?? {})).not.toContain('noticesSent');
  });

  it('takes notify before telegram when both are set', async () => {
    const telegram = new RecordingChannel('telegram');
    const notify = new RecordingChannel('notify');
    notices.use(telegram).use(notify);
    const req = await approvals.request(sendBroadcast, { text: 'hello' }, member);
    await notices.send(created(req.id));
    expect([notify.sent.length, telegram.sent.length]).toEqual([2, 0]);
  });

  it('logs a failed send and sends to that user alone on the next run', async () => {
    const channel = new RecordingChannel('telegram');
    channel.failing.add('rev-2');
    notices.use(channel);
    const req = await approvals.request(sendBroadcast, { text: 'hello' }, member);
    expect(await notices.send(created(req.id))).toEqual(['rev-1']);
    expect(errors).toEqual([{ m: 'approvals.notice.failed', f: { requestId: req.id, userId: 'rev-2', channel: 'telegram', error: 'Error: the chat of rev-2 is down' } }]);
    channel.failing.clear();
    expect(await notices.send(created(req.id))).toEqual(['rev-2']);
  });

  it('records no user that the channel cannot reach', async () => {
    const channel = new RecordingChannel('telegram');
    channel.unreachable.add('rev-1');
    notices.use(channel);
    const req = await approvals.request(sendBroadcast, { text: 'hello' }, member);
    expect(await notices.send(created(req.id))).toEqual(['rev-2']);
    expect(await recorded(req.id)).toEqual(['rev-2']);
  });

  it('sends nothing for a request that left pending or without a channel', async () => {
    const req = await approvals.request(sendBroadcast, { text: 'hello' }, member);
    expect(await notices.send(created(req.id))).toEqual([]);
    notices.use(new RecordingChannel('telegram'));
    await approvals.review(req.id, 'reject', { userId: 'rev-1', tenantId: TENANT_A, via: 'session' }, 'not now');
    expect(await notices.send(created(req.id))).toEqual([]);
  });
});
