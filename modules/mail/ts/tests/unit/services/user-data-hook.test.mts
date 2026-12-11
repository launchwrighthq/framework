import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mailOutbox, mailTables, mailUserDataHook } from '../../../src/index.mts';

const TENANT = '00000000-0000-4000-8000-00000000000a';
const OTHER_TENANT = '00000000-0000-4000-8000-00000000000b';
const NOW = new Date('2026-11-13T09:00:00Z');
const ANN = { email: 'ann_x@example.com', name: 'Ann Lovelace' };
/** An address that a LIKE pattern built from Ann's address would match. */
const BOB = { email: 'annyx@example.com', name: 'Bob Babbage' };

let db: Db;
beforeEach(async () => {
  db = await createTestDb(mailTables);
});
afterEach(async () => {
  await db.close();
});

/** The rows of one person: a sent and a pending row in the tenant, and a sent row without a tenant. */
async function seed(p: typeof ANN, key: string): Promise<void> {
  const row = { kind: 'invite', payload: { name: p.name }, availableAt: NOW };
  await db.insert(mailOutbox).values([
    { ...row, tenantId: TENANT, recipient: p.email, state: 'sent', dedupeKey: `${key}-1` },
    { ...row, tenantId: TENANT, recipient: `${p.name} <${p.email.toUpperCase()}>`, state: 'pending', dedupeKey: `${key}-2` },
    { ...row, tenantId: null, recipient: p.email, state: 'sent', dedupeKey: `${key}-3` },
  ]);
}

const rows = () => db.select().from(mailOutbox).orderBy(asc(mailOutbox.dedupeKey));
const erase = (emails: string[]) => db.transaction((tx) => mailUserDataHook.erase({ tx, tenantId: TENANT, userId: 'ann', now: NOW, emails }));

describe('mailUserDataHook', () => {
  beforeEach(async () => {
    await seed(ANN, 'ann');
    await seed(BOB, 'bob');
    // A row of another tenant names a different account with the same address.
    await db.insert(mailOutbox).values({ tenantId: OTHER_TENANT, kind: 'invite', payload: { name: ANN.name }, recipient: ANN.email, availableAt: NOW, dedupeKey: 'other' });
  });

  it('wipes the rows sent to the emails of the user and keeps the rows of the other address and tenant', async () => {
    await erase([ANN.email]);
    const after = await rows();
    const ann = after.filter((r) => r.dedupeKey?.startsWith('ann-'));
    expect(ann).toHaveLength(3);
    for (const r of ann) {
      expect(r.recipient).toMatch(/^erased:[0-9a-f]{64}$/);
      expect(r.payload).toBeNull();
    }
    const text = JSON.stringify(after.filter((r) => !r.dedupeKey?.startsWith('ann-') && r.dedupeKey !== 'other'));
    expect(text).toContain(BOB.email);
    expect(text).toContain(BOB.name);
    expect(after.find((r) => r.dedupeKey === 'other')).toMatchObject({ recipient: ANN.email, payload: { name: ANN.name } });
  });

  it('fails the pending row of the user so no mail goes out, and keeps the pending row of the other user', async () => {
    await erase([ANN.email]);
    const after = await rows();
    expect(after.find((r) => r.dedupeKey === 'ann-2')).toMatchObject({ state: 'failed', lastError: 'mail.recipient.erased' });
    expect(after.find((r) => r.dedupeKey === 'ann-1')).toMatchObject({ state: 'sent' });
    expect(after.find((r) => r.dedupeKey === 'bob-2')).toMatchObject({ state: 'pending', lastError: null });
  });

  it('changes nothing without emails and twice is safe', async () => {
    const before = JSON.stringify(await rows());
    await erase([]);
    expect(JSON.stringify(await rows())).toBe(before);
    await erase([ANN.email]);
    await erase([ANN.email]);
    expect((await rows()).filter((r) => r.recipient === ANN.email).map((r) => r.dedupeKey)).toEqual(['other']);
  });

  it('keeps a row without a tenant that names another user of the address', async () => {
    const row = { kind: 'invite', payload: { name: ANN.name }, availableAt: NOW, tenantId: null, recipient: ANN.email };
    await db.insert(mailOutbox).values([
      { ...row, userId: 'ann-of-b', dedupeKey: 'b-system' },
      { ...row, userId: 'ann', recipient: 'old-ann@example.com', dedupeKey: 'ann-moved' },
    ]);
    await erase([ANN.email]);
    const after = await rows();
    expect(after.find((r) => r.dedupeKey === 'b-system')).toMatchObject({ state: 'pending', recipient: ANN.email, payload: { name: ANN.name } });
    expect(after.find((r) => r.dedupeKey === 'ann-moved')).toMatchObject({ state: 'failed', lastError: 'mail.recipient.erased', payload: null });
  });

  it('exports the rows sent to the emails of the user without the payload', async () => {
    const out = (await db.transaction((tx) => mailUserDataHook.export!({ tx, tenantId: TENANT, userId: 'ann', now: NOW, emails: [ANN.email] }))) as { outbox: Array<Record<string, unknown>> };
    expect(out.outbox.map((r) => r.dedupe_key).sort()).toEqual(['ann-1', 'ann-2', 'ann-3']);
    expect(out.outbox.every((r) => !('payload' in r))).toBe(true);
    expect(JSON.stringify(out)).not.toContain(BOB.email);
  });
});
