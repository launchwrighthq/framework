// Credit per fill transaction: two payments whose proofs share a transaction split what it
// carried, whatever the rest of each proof string says.
import type { Db } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { credits, type FakeWebhookBody, money, type SettlementProof } from '../../../src/index.mts';
import { proofRefs } from '../../../src/services/proof-credits.mts';
import { createPaymentsTestDb } from '../../../src/testing/index.mts';
import { deliver, makeService, type ServiceWorld, TENANT, USER } from '../../support/service.mts';

const DEPOSIT_DRIVER = { checkout: 'deposit', polling: true, proofs: true };
const H1 = `0x${'1'.repeat(64)}`;
const H2 = `0x${'2'.repeat(64)}`;

let db: Db;

beforeEach(async () => {
  db = await createPaymentsTestDb();
});

afterEach(async () => {
  await db.close();
});

function buy(world: ServiceWorld) {
  return world.service.checkout({ subject: USER, price: { currency: 'USD', minor: 999 }, title: 'Pro pack' });
}

function event(ref: string, id = `evt_${ref}`): FakeWebhookBody {
  return { id, type: 'payment.updated', providerRef: ref, status: 'succeeded', amount: { currency: 'USD', minor: '999' } };
}

/** A proof as the relay driver gives it: one part per transaction, `minor` US cents each. */
function relayProof(parts: Array<[string, number]>): SettlementProof {
  const total = parts.reduce((sum, [, minor]) => sum + minor, 0);
  return { received: money('USD', total), proof: `8453:${parts.map(([h]) => h).join(',')}`, parts: parts.map(([h, minor]) => ({ ref: `8453:${h}`, received: money('USD', minor) })) };
}

describe('claimProof', () => {
  it('refuses a second payment whose proof names the fill transaction that a first payment took', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const a = await buy(world);
    const b = await buy(world);
    world.fake.setProof(a.payment.providerRef as string, relayProof([[H1, 999]]));
    // The second request names one more transaction, which carried nothing to the treasury.
    world.fake.setProof(b.payment.providerRef as string, relayProof([[H1, 999], [H2, 0]]));
    expect(await deliver(world, event(a.payment.providerRef as string))).toBe('settled');
    expect(await deliver(world, event(b.payment.providerRef as string))).toBe('underpaid');
    expect((await world.service.getPayment(TENANT, b.payment.id))?.state).toBe('pending');
  });

  it('records what each settled payment took from each transaction', async () => {
    const world = makeService(db, DEPOSIT_DRIVER);
    const a = await buy(world);
    const b = await buy(world);
    world.fake.setProof(a.payment.providerRef as string, relayProof([[H1, 600], [H2, 1398]]));
    world.fake.setProof(b.payment.providerRef as string, relayProof([[H2, 1398]]));
    expect(await deliver(world, event(a.payment.providerRef as string))).toBe('settled');
    expect(await deliver(world, event(b.payment.providerRef as string))).toBe('settled');
    const rows = await db.select({ ref: credits.ref, paymentId: credits.paymentId, amount: credits.amount, currency: credits.currency }).from(credits);
    // 999 for the first payment: all 600 of H1, then 399 of H2. The second takes 999 of the 999 left in H2.
    expect(rows.sort((x, y) => `${x.paymentId}${x.ref}`.localeCompare(`${y.paymentId}${y.ref}`))).toEqual(
      [
        { ref: `8453:${H1}`, paymentId: a.payment.id, amount: 600n, currency: 'USD' },
        { ref: `8453:${H2}`, paymentId: a.payment.id, amount: 399n, currency: 'USD' },
        { ref: `8453:${H2}`, paymentId: b.payment.id, amount: 999n, currency: 'USD' },
      ].sort((x, y) => `${x.paymentId}${x.ref}`.localeCompare(`${y.paymentId}${y.ref}`)),
    );
  });
});

describe('proofRefs', () => {
  it('gives one ref per transaction of a relay proof string, and the whole string for any other', () => {
    expect(proofRefs(`8453:${H1},${H2}`)).toEqual([`8453:${H1}`, `8453:${H2}`]);
    expect(proofRefs(`8453:${H1}`)).toEqual([`8453:${H1}`]);
    expect(proofRefs('fake:fake_ref')).toEqual(['fake:fake_ref']);
  });
});
