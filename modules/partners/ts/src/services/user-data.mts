// The user data hook of `partners`. The markers of the tables find a row by its `user_id`, so they
// never reach the partner of an owner: the wallet sits in the partner, in each version of its terms
// and in its payouts. An owner who is still owed money, or who waits for a payout, is not erased.
import { type Db, erasableTables, eraseRows, type UserDataHook } from '@launchwrighthq/db';
import type { Actor } from '@launchwrighthq/kernel';
import { and, eq, inArray, sql, sum } from 'drizzle-orm';
import { ledger, type PartnerRow, partners, payouts, termsHistory } from '../schema.mts';
import { waitingOf } from './ledger-waiting.mts';
import { partnerError } from './errors.mts';
import type { PartnerService } from './partners.mts';

const ownedBy = (db: Db, tenantId: string, userId: string) => db.select().from(partners).where(and(eq(partners.tenantId, tenantId), eq(partners.ownerId, userId)));

/** Throws 409 `partners.erase.payout`, `partners.erase.waiting` or `partners.erase.balance` for a partner that still waits for money. */
async function refuseOpenMoney(tx: Db, partner: PartnerRow): Promise<void> {
  const [open] = await tx
    .select({ id: payouts.id })
    .from(payouts)
    .where(and(eq(payouts.tenantId, partner.tenantId), eq(payouts.partnerId, partner.id), eq(payouts.state, 'pending')))
    .limit(1);
  if (open !== undefined) {
    throw partnerError(409, 'partners.erase.payout', `The partner ${partner.slug} has an open payout. Decide it, then erase the owner.`, { slug: partner.slug, payoutId: open.id });
  }
  // A removed partner cannot ask for a payout, so its lines hold nothing that a wallet can take.
  if (partner.status === 'removed') return;
  const { payments, currencies } = await waitingOf(tx, partner);
  if (payments > 0) {
    throw partnerError(409, 'partners.erase.waiting', `The partner ${partner.slug} has ${payments} payments that wait for a rate (${currencies.join(', ')}). Add the rates or remove the partner, then erase the owner.`, {
      slug: partner.slug,
      payments,
    });
  }
  const sums = await tx.select({ currency: ledger.currency, minor: sum(ledger.amountMinor) }).from(ledger).where(and(eq(ledger.tenantId, partner.tenantId), eq(ledger.partnerId, partner.id))).groupBy(ledger.currency);
  const balance = sums.find((b) => Number(b.minor ?? 0) > 0);
  if (balance === undefined) return;
  throw partnerError(409, 'partners.erase.balance', `The partner ${partner.slug} has a balance of ${balance.minor} ${balance.currency} in minor units. Pay it out or remove the partner, then erase the owner.`, {
    slug: partner.slug,
    currency: balance.currency,
  });
}

/** Wipes the wallets. A payout keeps a hash, because its address is NOT NULL. */
async function wipeWallets(tx: Db, tenantId: string, ids: string[], now: Date): Promise<void> {
  await tx.update(partners).set({ payoutRail: null, payoutAddress: null }).where(and(eq(partners.tenantId, tenantId), inArray(partners.id, ids)));
  await tx.update(termsHistory).set({ payoutRail: null, payoutAddress: null }).where(and(eq(termsHistory.tenantId, tenantId), inArray(termsHistory.partnerId, ids)));
  const list = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  for (const t of erasableTables([payouts])) await eraseRows(tx, t, sql`${sql.identifier('partner_id')} in (${list})`, now);
}

/** The hook that the provider registers in `USER_DATA`. A partner that the erasure paused stays paused after a restore. */
export function partnersUserDataHook(service: () => PartnerService): UserDataHook<Db> {
  return {
    module: 'partners',
    order: 40,
    // The money of a partner: a person whom it brought does not see what the partner earned from them.
    omits: ['partners.ledger', 'partners.unearned'],
    async export({ tx, tenantId, userId }) {
      const owned = await ownedBy(tx, tenantId, userId);
      const ids = owned.map((p) => p.id);
      if (ids.length === 0) return { partners: [], terms: [], payouts: [] };
      return {
        partners: owned.map((p) => ({ id: p.id, slug: p.slug, name: p.name, status: p.status, payoutRail: p.payoutRail, payoutAddress: p.payoutAddress, createdAt: p.createdAt })),
        terms: await tx.select().from(termsHistory).where(and(eq(termsHistory.tenantId, tenantId), inArray(termsHistory.partnerId, ids))),
        payouts: await tx.select().from(payouts).where(and(eq(payouts.tenantId, tenantId), inArray(payouts.partnerId, ids))),
      };
    },
    async erase({ tx, tenantId, userId, now }) {
      // The lock holds back an earning that would open a balance after the check.
      const owned = await ownedBy(tx, tenantId, userId).for('update');
      if (owned.length === 0) return;
      for (const partner of owned) await refuseOpenMoney(tx, partner);
      const actor: Actor = { userId: 'system', tenantId, via: 'system' };
      for (const p of owned) if (p.status !== 'removed') await service().setActive(tenantId, p.id, { active: false }, actor, { tx });
      await wipeWallets(tx, tenantId, owned.map((p) => p.id), now);
    },
  };
}
