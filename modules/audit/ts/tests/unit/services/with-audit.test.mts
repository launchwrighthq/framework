import { createContainer } from '@launchwrighthq/kernel';
import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Actor, AUDIT, type AuditContext, auditLog, AuditService, withAudit } from '../../../src/index.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';

let db: Db;
let log: AuditService;
let ctx: AuditContext;

beforeEach(async () => {
  db = await createTestDb([auditLog]);
  log = new AuditService(db);
  const container = createContainer();
  container.instance(AUDIT, log);
  const actor: Actor = { userId: 'user-bob', tenantId: T1, via: 'mcp', impersonatorId: 'user-admin' };
  ctx = { actor, get: (t) => container.get(t) };
});
afterEach(async () => db.close());

interface Note {
  id: string;
  name: string;
  status: string;
}

describe('withAudit', () => {
  it('records before, after, actor and tenant for a successful call', async () => {
    const store = new Map<string, Note>([['c1', { id: 'c1', name: 'Welcome', status: 'draft' }]]);
    const publish = withAudit(
      async (input: { id: string }) => {
        const next = { ...(store.get(input.id) as Note), status: 'published' };
        store.set(input.id, next);
        return next;
      },
      {
        action: 'notes.publish',
        entity: 'note',
        entityIdFrom: (input) => input.id,
        before: (input) => ({ ...store.get(input.id) }),
        meta: () => ({ reason: 'ready' }),
      },
    );
    const result = await publish({ id: 'c1' }, ctx);
    expect(result.status).toBe('published');
    const [row] = (await log.query({ tenantId: T1, limit: 5 })).rows;
    expect(row).toMatchObject({
      actorId: 'user-bob',
      impersonatorId: 'user-admin',
      via: 'mcp',
      action: 'notes.publish',
      entity: 'note',
      entityId: 'c1',
      before: { status: 'draft' },
      after: { status: 'published' },
      meta: { reason: 'ready' },
    });
  });

  it('takes the entity id from the result for a create', async () => {
    const create = withAudit(async (input: { name: string }) => ({ id: 'new-1', name: input.name }), {
      action: 'notes.create',
      entity: 'note',
      entityIdFrom: (_input, result) => result.id,
    });
    await create({ name: 'Welcome' }, ctx);
    const [row] = (await log.query({ tenantId: T1, limit: 5 })).rows;
    expect(row).toMatchObject({ entityId: 'new-1', before: null, after: { id: 'new-1', name: 'Welcome' } });
  });

  it('records nothing when the handler throws', async () => {
    const fail = withAudit(
      async () => {
        throw new Error('no');
      },
      { action: 'x.fail', entity: 'x', entityIdFrom: () => 'x1' },
    );
    await expect(fail({}, ctx)).rejects.toThrow('no');
    expect((await log.query({ tenantId: T1, limit: 5 })).rows).toEqual([]);
  });
});

describe('withAudit reason and ip', () => {
  it('records the reason of the options and the address of the context', async () => {
    const remove = withAudit(async (input: { id: string; why: string }) => ({ id: input.id }), {
      action: 'notes.delete',
      entity: 'note',
      entityIdFrom: (input) => input.id,
      reason: (input) => input.why,
    });
    await remove({ id: 'c9', why: 'Duplicate' }, { ...ctx, ip: '198.51.100.4' });
    const [row] = (await log.query({ tenantId: T1, limit: 1 })).rows;
    expect(row).toMatchObject({ entityId: 'c9', reason: 'Duplicate', ip: '198.51.100.4' });
  });
});
