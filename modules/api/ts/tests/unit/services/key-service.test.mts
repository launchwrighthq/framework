// `KeyService` over a table and a key format of its own, as another module uses it.
import { col, type Db, table } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import type { AccountStatus } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { eq } from 'drizzle-orm';
import { uniqueIndex } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeyFormat, KeyService, sha256Hex } from '../../../src/index.mts';
import { T1 } from '../../support/api.mts';

const deviceKeys = table(
  'devices',
  'keys',
  {
    id: col.id(),
    tenantId: col.tenantId(),
    createdBy: col.text(),
    prefix: col.text(),
    hash: col.text(),
    lastUsedAt: col.timestamp().nullable(),
    revokedAt: col.timestamp().nullable(),
    revokedBy: col.text().nullable(),
  },
  (t) => [uniqueIndex('devices_keys_hash').on(t.hash)],
);

const T2 = '0190f0f0-0000-7000-8000-000000000002';
const KEY = /^dev_[A-Za-z0-9_-]{43}$/;

let db: Db;
let clock: ReturnType<typeof fakeClock>;
let status: AccountStatus;
let keys: KeyService<typeof deviceKeys>;

beforeEach(async () => {
  db = await createTestDb([deviceKeys]);
  clock = fakeClock('2026-12-22T10:00:00Z');
  status = 'active';
  keys = new KeyService(db, deviceKeys, {
    format: new KeyFormat({ prefix: 'dev_', lookupLength: 8, separator: '', secretLength: 35, alphabet: 'base64url' }),
    person: (row) => row.createdBy,
    accounts: () => ({ status: async (_tenantId, userId) => (userId === 'u1' ? status : 'active') }),
    now: () => clock.date(),
  });
});

afterEach(async () => {
  await db.close();
});

const mint = (createdBy = 'u1') => keys.mint({ tenantId: T1, createdBy });

describe('KeyService.mint', () => {
  it('gives a key of the format and stores only its lookup part and its SHA-256', async () => {
    const { key, row } = await mint();
    expect(key).toMatch(KEY);
    expect(row).toMatchObject({ tenantId: T1, createdBy: 'u1', prefix: key.slice(0, 12), hash: sha256Hex(key) });
  });

  it('writes in the transaction that it gets', async () => {
    const undone = db.transaction(async (tx) => {
      await keys.mint({ tenantId: T1, createdBy: 'u1' }, { tx });
      throw new RangeError('undo');
    });
    await expect(undone).rejects.toThrow(RangeError);
    expect(await db.select().from(deviceKeys)).toEqual([]);
  });
});

describe('KeyService.verify', () => {
  it('gives the row of a live key and undefined for any other text', async () => {
    const { key, row } = await mint();
    expect((await keys.verify(key))?.id).toBe(row.id);
    expect(await keys.verify(`${key.slice(0, 12)}${'A'.repeat(35)}`)).toBeUndefined();
    expect(await keys.verify('dev_short')).toBeUndefined();
  });

  it.each<AccountStatus>(['blocked', 'deleted'])('answers 403 for the key of a person whose account is %s', async (state) => {
    const { key } = await mint();
    const other = await mint('u2');
    status = state;
    await expect(keys.verify(key)).rejects.toMatchObject({ status: 403, code: 'api.key.suspended' });
    expect((await keys.verify(other.key))?.id).toBe(other.row.id);
  });

  it('writes the last use at most once a minute', async () => {
    const { key } = await mint();
    const used = async () => {
      await keys.verify(key);
      return (await db.select().from(deviceKeys))[0]?.lastUsedAt?.toISOString();
    };
    expect(await used()).toBe('2026-12-22T10:00:00.000Z');
    await clock.advance(59_000);
    expect(await used()).toBe('2026-12-22T10:00:00.000Z');
    await clock.advance(1_000);
    expect(await used()).toBe('2026-12-22T10:01:00.000Z');
  });
});

describe('KeyService.rotate', () => {
  it('stops the old key at once and keeps the row', async () => {
    const { key, row } = await mint();
    const rotated = await keys.rotate(T1, row.id, () => ({ lastUsedAt: null }));
    expect(rotated?.row).toMatchObject({ id: row.id, prefix: row.prefix });
    expect(await keys.verify(key)).toBeUndefined();
    expect((await keys.verify(rotated?.key ?? ''))?.id).toBe(row.id);
  });

  it('leaves the key as it is when the caller refuses the row', async () => {
    const { key, row } = await mint();
    const refused = keys.rotate(T1, row.id, () => {
      throw new RangeError('not yours');
    });
    await expect(refused).rejects.toThrow(RangeError);
    expect((await keys.verify(key))?.id).toBe(row.id);
  });

  it('gives undefined for the key of another tenant', async () => {
    const { row } = await mint();
    expect(await keys.rotate(T2, row.id)).toBeUndefined();
  });
});

describe('KeyService.revoke', () => {
  it('stops the live keys that match and gives their rows once', async () => {
    const mine = await mint();
    const other = await mint('u2');
    const revoke = () => keys.revoke(T1, eq(deviceKeys.createdBy, 'u1'), { revokedBy: 'admin' });
    expect(await revoke()).toMatchObject([{ id: mine.row.id, revokedBy: 'admin', revokedAt: clock.date() }]);
    expect(await revoke()).toEqual([]);
    expect(await keys.verify(mine.key)).toBeUndefined();
    expect((await keys.verify(other.key))?.id).toBe(other.row.id);
  });
});
