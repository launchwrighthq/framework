// The ledger under two replicas, on the test Postgres: two goals of one user at once pay once under
// `first` and `highest`, and two refunds of one payment at once take each part once.
import { randomUUID } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import { createDb, type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { committedDb } from '@launchwrighthq/db/testing';
import { claims, referralsTables } from '@launchwrighthq/referrals';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ledger, links, partners, type PartnerRow, partnersTables } from '../../../src/schema.mts';
import { claimAttribution, LedgerService } from '../../../src/services/ledger.mts';
import { frameworkRails } from '../../../src/services/rails.mts';
import { type CpaRule, TermsService } from '../../../src/services/terms.mts';

const TENANT = DEFAULT_TENANT_ID;
const ACTOR = { userId: 'operator-1', tenantId: TENANT };
const worker = await committedDb({ tables: [...referralsTables, ...partnersTables] });
const open: Db[] = [];

afterAll(async () => {
  for (const db of open) await db.close();
});

/** The money services of one replica: its own pool. */
async function replica() {
  const db = await createDb({ driver: 'pg', url: worker.url });
  open.push(db);
  const audit = { record: async () => undefined } as unknown as AuditLog;
  const terms = new TermsService(db, { rails: frameworkRails(), audit: () => audit });
  return { db, terms, ledger: new LedgerService(db, { terms, attribution: claimAttribution }) };
}

/** A partner, and a user who claimed its link. */
async function world(): Promise<{ partner: PartnerRow; userId: string }> {
  const ownerId = randomUUID();
  const userId = randomUUID();
  const token = `p_${randomUUID().slice(0, 8)}`;
  const [partner] = await worker.db.insert(partners).values({ tenantId: TENANT, ownerId, slug: `p-${randomUUID().slice(0, 8)}`, name: 'Acme', createdBy: 'seed' }).returning();
  const row = partner as PartnerRow;
  const [link] = await worker.db.insert(links).values({ tenantId: TENANT, partnerId: row.id, code: 1, name: 'Link', token, createdBy: 'seed' }).returning();
  await worker.db.insert(claims).values({ tenantId: TENANT, inviterId: ownerId, inviteeId: userId, linkToken: token, partnerLinkId: link?.id ?? null, state: 'confirmed' });
  return { partner: row, userId };
}

/** Resolves when a session of the test database waits for a lock. */
async function blocked(): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await worker.db.select({ n: sql<number>`(select count(*)::int from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock')` }).from(sql`(select 1) as one`);
    if (Number(row?.n ?? 0) === 0) throw new Error('no session waits for a lock');
  });
}

const amounts = async (partnerId: string) => (await worker.db.select().from(ledger).where(eq(ledger.partnerId, partnerId))).map((r) => r.amountMinor).sort((a, b) => a - b);

describe('two goals of one user at once', () => {
  it.each<[CpaRule, number]>([
    ['first', 400],
    ['highest', 900],
  ])('pay under the rule %s as if one came after the other', async (cpaRule, sum) => {
    const [a, b] = [await replica(), await replica()];
    const { partner, userId } = await world();
    await a.terms.set(partner, { model: 'cpa', cpaRule, goalPrices: { '1': 400, '2': 900 } }, ACTOR);
    const at = new Date();
    const goal = (goalNumber: number) => ({ tenantId: TENANT, partnerId: partner.id, goalNumber, userId, at });
    let second: Promise<unknown> | undefined;
    // The first goal holds its transaction open until the second one waits for it.
    await a.db.transaction(async (tx) => {
      await a.ledger.earnGoal(goal(1), { tx });
      second = b.ledger.earnGoal(goal(2));
      await blocked();
    });
    await second;
    expect((await amounts(partner.id)).reduce((n, x) => n + x, 0)).toBe(sum);
  });
});

describe('two refunds of one payment at once', () => {
  it('take each part of the share once', async () => {
    const [a, b] = [await replica(), await replica()];
    const { partner, userId } = await world();
    await a.terms.set(partner, { model: 'share', shareBp: 2_000 }, ACTOR);
    const at = new Date();
    const paymentId = randomUUID();
    await a.ledger.earnShare({ tenantId: TENANT, paymentId, userId, priceMinor: 10_000n, feeMinor: null, currency: 'USD', settledAt: at });
    const refund = (refundRef: string, refundedMinor: bigint) => ({ tenantId: TENANT, paymentId, refundRef, back: { refundedMinor, priceMinor: 10_000n }, at });
    let second: Promise<unknown> | undefined;
    await a.db.transaction(async (tx) => {
      await a.ledger.refundShare(refund('re-1', 3_000n), { tx });
      second = b.ledger.refundShare(refund('re-2', 5_000n));
      await blocked();
    });
    await second;
    expect(await amounts(partner.id)).toEqual([-600, -400, 2_000]);
  });
});
