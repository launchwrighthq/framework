import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import type { EventBus } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { type Actor, createPermissionRegistry, rbacPermissions, RbacStore, rolePermissions, roles, userRoles } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loraConfig } from '../../../src/config.mts';
import { loraPermissions, loras, LoraService, type RegisterLoraInput, SYSTEM_TENANT_ID } from '../../../src/index.mts';

const T1 = '0190f0f0-0000-7000-8000-000000000001';
const T2 = '0190f0f0-0000-7000-8000-000000000002';
const SHA = 'a'.repeat(64);

const SYSTEM_T1: Actor = { userId: 'system', tenantId: T1, via: 'system' };

let db: Db;
let rbac: RbacStore;
let catalog: LoraService;

function actor(userId: string, tenantId = T1): Actor {
  return { userId, tenantId, via: 'session' };
}

function input(over: Partial<RegisterLoraInput> = {}): RegisterLoraInput {
  return {
    owner: { kind: 'tenant' },
    name: 'poster-style',
    baseModel: 'flux-dev',
    triggerWords: ['pstyle'],
    sha256: SHA,
    sizeBytes: 1234,
    storageKey: 'lora/t1/poster-style.safetensors',
    ...over,
  };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

beforeEach(async () => {
  db = await createTestDb([roles, rolePermissions, userRoles, loras]);
  rbac = new RbacStore(db, createPermissionRegistry([rbacPermissions, loraPermissions]));
  catalog = new LoraService({ db, rbac }, { maxLimit: 20 });

  // `staff` holds every lora leaf in every tenant (a global assignment). `admin1` holds them in T1
  // only. `viewer` holds `lora.read` in T1 only.
  const editor = await rbac.createRole(SYSTEM_T1, { slug: 'lora-editor', label: 'LoRA editor' });
  await rbac.grant(SYSTEM_T1, editor.id, ['lora.read', 'lora.write', 'lora.review']);
  const reader = await rbac.createRole(SYSTEM_T1, { slug: 'lora-reader', label: 'LoRA reader' });
  await rbac.grant(SYSTEM_T1, reader.id, ['lora.read']);
  await rbac.assign(SYSTEM_T1, 'staff', editor.id);
  await rbac.assign(SYSTEM_T1, 'admin1', editor.id, T1);
  await rbac.assign(SYSTEM_T1, 'admin2', editor.id, T2);
  await rbac.assign(SYSTEM_T1, 'viewer', reader.id, T1);
});

afterEach(async () => db.close());

describe('register', () => {
  it('stores a pending tenant row with version 1, then the next version', async () => {
    const first = await catalog.register(actor('admin1'), input({ trainer: 'ai-toolkit', meta: { steps: 2000 } }));
    expect(first).toMatchObject({
      tenantId: T1,
      ownerKind: 'tenant',
      ownerId: T1,
      name: 'poster-style',
      version: 1,
      baseModel: 'flux-dev',
      triggerWords: ['pstyle'],
      sha256: SHA,
      sizeBytes: 1234,
      trainer: 'ai-toolkit',
      meta: { steps: 2000 },
      reviewStatus: 'pending',
      reviewedBy: null,
      createdBy: 'admin1',
    });
    expect((await catalog.register(actor('admin1'), input())).version).toBe(2);
    // Another owner and another name start at 1 again.
    expect((await catalog.register(actor('admin1'), input({ owner: { kind: 'user' } }))).version).toBe(1);
    expect((await catalog.register(actor('admin1'), input({ name: 'other' }))).version).toBe(1);
  });

  it('stores a user row for the actor or for the named user', async () => {
    expect(await catalog.register(actor('admin1'), input({ owner: { kind: 'user' } }))).toMatchObject({ ownerKind: 'user', ownerId: 'admin1', tenantId: T1 });
    expect(await catalog.register(actor('admin1'), input({ owner: { kind: 'user', userId: 'u7' } }))).toMatchObject({ ownerKind: 'user', ownerId: 'u7' });
  });

  it('stores a system row under SYSTEM_TENANT_ID, for a global writer or a system actor only', async () => {
    const row = await catalog.register(actor('staff'), input({ owner: { kind: 'system' } }));
    expect(row).toMatchObject({ tenantId: SYSTEM_TENANT_ID, ownerKind: 'system', ownerId: 'system', createdBy: 'staff' });
    expect(await catalog.register(SYSTEM_T1, input({ owner: { kind: 'system' } }))).toMatchObject({ version: 2, createdBy: 'system' });
    const error = await failure(catalog.register(actor('admin1'), input({ owner: { kind: 'system' } })));
    expect(error).toMatchObject({ code: 'lora.forbidden', context: { permission: 'lora.write', tenantId: SYSTEM_TENANT_ID } });
  });

  it('refuses a writer without lora.write and a taken version', async () => {
    expect(await failure(catalog.register(actor('viewer'), input()))).toMatchObject({ code: 'lora.forbidden' });
    expect(await failure(catalog.register(actor('admin2', T1), input()))).toMatchObject({ code: 'lora.forbidden' });
    await catalog.register(actor('admin1'), input({ version: 3 }));
    expect(await failure(catalog.register(actor('admin1'), input({ version: 3 })))).toMatchObject({ code: 'lora.version.exists' });
    expect((await catalog.register(actor('admin1'), input())).version).toBe(4);
  });

  it('gives each of several parallel registers its own version', async () => {
    const rows = await Promise.all([1, 2, 3].map(() => catalog.register(actor('admin1'), input())));
    expect(rows.map((r) => r.version).sort()).toEqual([1, 2, 3]);
  });

  it('refuses a bad input', async () => {
    const bad: Array<[Partial<RegisterLoraInput>, string]> = [
      [{ name: 'Bad Name' }, 'name'],
      [{ baseModel: '' }, 'baseModel'],
      [{ sha256: 'ABC' }, 'sha256'],
      [{ sizeBytes: 0 }, 'sizeBytes'],
      [{ storageKey: '' }, 'storageKey'],
      [{ version: 0 }, 'version'],
      [{ triggerWords: [' '] }, 'triggerWords'],
      [{ owner: { kind: 'robot' } as never }, 'owner.kind'],
    ];
    for (const [over, field] of bad) {
      expect(await failure(catalog.register(actor('admin1'), input(over)))).toMatchObject({ code: 'lora.register.invalid', context: { field } });
    }
  });
});

describe('list and get', () => {
  it('give the rows of the tenant and the system rows, never the rows of another tenant', async () => {
    const system = await catalog.register(actor('staff'), input({ owner: { kind: 'system' }, name: 'sys' }));
    const mine = await catalog.register(actor('admin1'), input({ name: 'mine' }));
    const other = await catalog.register(actor('admin2', T2), input({ name: 'theirs' }));

    const names = async (a: Actor, filter = {}) => (await catalog.list(a, filter)).map((r) => r.name).sort();
    expect(await names(actor('viewer'))).toEqual(['mine', 'sys']);
    expect(await names(actor('admin2', T2))).toEqual(['sys', 'theirs']);
    expect(await names(actor('viewer'), { includeSystem: false })).toEqual(['mine']);

    expect(await catalog.get(actor('viewer'), system.id)).toMatchObject({ name: 'sys' });
    expect(await catalog.get(actor('viewer'), mine.id)).toMatchObject({ name: 'mine' });
    expect(await catalog.get(actor('viewer'), other.id)).toBeUndefined();
    expect(await catalog.get(actor('viewer'), 'not-a-uuid')).toBeUndefined();
  });

  it('filter by base model, review status, owner and name, and page', async () => {
    await catalog.register(actor('admin1'), input({ name: 'a', baseModel: 'sdxl' }));
    const b = await catalog.register(actor('admin1'), input({ name: 'b' }));
    await catalog.register(actor('admin1'), input({ name: 'c', owner: { kind: 'user', userId: 'u9' } }));
    await catalog.review(actor('admin1'), b.id, 'approved');
    await db.execute(sql`update lora_loras set created_at = '2020-01-01T00:00:00Z' where name = 'a'`);

    const names = async (filter: object) => (await catalog.list(actor('viewer'), filter)).map((r) => r.name);
    expect(await names({ baseModel: 'sdxl' })).toEqual(['a']);
    expect(await names({ reviewStatus: 'approved' })).toEqual(['b']);
    expect(await names({ ownerKind: 'user', ownerId: 'u9' })).toEqual(['c']);
    expect(await names({ name: 'b' })).toEqual(['b']);
    expect(await names({ limit: 1, offset: 2 })).toEqual(['a']);
  });

  it('gives a page of config lora.defaultLimit when the caller names no limit', async () => {
    const small = new LoraService({ db, rbac }, loraConfig.parse({ maxLimit: 20, defaultLimit: 2 }));
    for (const name of ['a', 'b', 'c']) await small.register(actor('admin1'), input({ name }));
    expect(await small.list(actor('viewer'))).toHaveLength(2);
    expect(await small.list(actor('viewer'), { limit: 3 })).toHaveLength(3);
  });

  it('refuses a reader without lora.read and a bad filter', async () => {
    expect(await failure(catalog.list(actor('nobody')))).toMatchObject({ code: 'lora.forbidden', context: { permission: 'lora.read' } });
    expect(await failure(catalog.get(actor('nobody'), '0190f0f0-0000-7000-8000-0000000000ff'))).toMatchObject({ code: 'lora.forbidden' });
    expect(await failure(catalog.list(actor('viewer'), { limit: 21 }))).toMatchObject({ code: 'db.page.invalid' });
    expect(await failure(catalog.list(actor('viewer'), { offset: -1 }))).toMatchObject({ code: 'lora.list.offset' });
    expect(await failure(catalog.list(actor('viewer'), { reviewStatus: 'maybe' as never }))).toMatchObject({ code: 'lora.list.status' });
    expect(await failure(catalog.list(actor('viewer'), { ownerKind: 'robot' as never }))).toMatchObject({ code: 'lora.list.owner' });
  });
});

describe('review', () => {
  it('approves and rejects a tenant row, and a later decision replaces an earlier one', async () => {
    const row = await catalog.register(actor('admin1'), input());
    const approved = await catalog.review(actor('admin1'), row.id, 'approved', 'looks right');
    expect(approved).toMatchObject({ reviewStatus: 'approved', reviewedBy: 'admin1', reviewReason: 'looks right' });
    expect(approved.reviewedAt).toBeInstanceOf(Date);
    expect(await catalog.review(actor('staff'), row.id, 'rejected')).toMatchObject({ reviewStatus: 'rejected', reviewedBy: 'staff', reviewReason: null });
  });

  it('stamps reviewedAt from the injected clock', async () => {
    const at = '2026-03-04T05:06:07Z';
    const clocked = new LoraService({ db, rbac, clock: fakeClock(at) }, { maxLimit: 20 });
    const row = await clocked.register(actor('admin1'), input());
    const reviewed = await clocked.review(actor('admin1'), row.id, 'approved');
    expect(reviewed.reviewedAt).toEqual(new Date(at));
  });

  it('reviews a system row only with lora.review in the system catalog', async () => {
    const row = await catalog.register(actor('staff'), input({ owner: { kind: 'system' } }));
    expect(await failure(catalog.review(actor('admin1'), row.id, 'approved'))).toMatchObject({ code: 'lora.forbidden', context: { tenantId: SYSTEM_TENANT_ID } });
    expect(await catalog.review(actor('staff', T2), row.id, 'approved')).toMatchObject({ reviewStatus: 'approved', tenantId: SYSTEM_TENANT_ID });
  });

  it('refuses a reviewer without lora.review, a row of another tenant and a bad decision', async () => {
    const row = await catalog.register(actor('admin1'), input());
    expect(await failure(catalog.review(actor('viewer'), row.id, 'approved'))).toMatchObject({ code: 'lora.forbidden', context: { permission: 'lora.review' } });
    expect(await failure(catalog.review(actor('admin2', T2), row.id, 'approved'))).toMatchObject({ code: 'lora.not-found' });
    expect(await failure(catalog.review(actor('admin1'), row.id, 'pending' as never))).toMatchObject({ code: 'lora.review.decision' });
  });
});

describe('events', () => {
  it('emits an event after each register and each review', async () => {
    const seen: Array<[string, unknown]> = [];
    const events: Pick<EventBus, 'emit'> = { emit: async (e, payload) => void seen.push([e.name, payload]) };
    const withEvents = new LoraService({ db, rbac, events }, { maxLimit: 20 });
    const row = await withEvents.register(actor('admin1'), input());
    await withEvents.review(actor('admin1'), row.id, 'approved');
    const payload = { loraId: row.id, tenantId: T1, ownerKind: 'tenant', ownerId: T1, name: 'poster-style', version: 1 };
    expect(seen).toEqual([
      ['lora.lora_registered', { ...payload, reviewStatus: 'pending' }],
      ['lora.lora_reviewed', { ...payload, reviewStatus: 'approved' }],
    ]);
  });

  it('rolls back a register and a review when their event write fails', async () => {
    const row = await catalog.register(actor('admin1'), input());
    // An emit that throws stands for an outbox write that fails in the transaction of the change.
    const events: Pick<EventBus, 'emit'> = {
      emit: async () => {
        throw new Error('outbox write failed');
      },
    };
    const failing = new LoraService({ db, rbac, events }, { maxLimit: 20 });
    expect(await failure(failing.register(actor('admin1'), input({ name: 'second' })))).toMatchObject({ message: 'outbox write failed' });
    expect(await failure(failing.review(actor('admin1'), row.id, 'approved'))).toMatchObject({ message: 'outbox write failed' });
    expect((await db.select().from(loras)).map((r) => [r.name, r.reviewStatus])).toEqual([['poster-style', 'pending']]);
  });
});
