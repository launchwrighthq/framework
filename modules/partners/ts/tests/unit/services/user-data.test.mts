// The erasure and the export of an owner through the user data service of `auth`.
import { USER_DATA_SERVICE } from '@launchwrighthq/auth';
import { createTables } from '@launchwrighthq/db/testing';
import { mailTables } from '@launchwrighthq/mail';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ledger, partners, payouts, type PartnerRow, termsHistory, unearned } from '../../../src/schema.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';
import { TENANT } from '../../support/app.mts';

const WALLET = `0x${'a1'.repeat(20)}`;
const at = new Date('2026-03-01T00:00:00Z');

let t: MoneyApp;
let owner: string;
let partner: PartnerRow;
beforeEach(async () => {
  t = await moneyApp();
  // The user data hook of `mail` reads its outbox.
  await createTables(t.db, mailTables);
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  await services(t).terms.set(partner, { model: 'share', shareBp: 1_000, rail: 'usdt_erc20', address: WALLET }, operatorActor('op'));
});
afterEach(async () => {
  await t.close();
});

const erase = () => t.app.get(USER_DATA_SERVICE).eraseUser(owner);
const line = (kind: string, amountMinor: number, userId: string | null = null) => ({ tenantId: TENANT, partnerId: partner.id, kind, amountMinor, currency: 'USD', userId, earnedAt: at, availableAt: at });
const payout = (state: string) => ({ tenantId: TENANT, partnerId: partner.id, amountMinor: 500, currency: 'USD', rail: 'usdt_erc20', address: WALLET, state, requestedBy: owner, requestedAt: at });
const rowNow = async () => (await t.db.select().from(partners).where(eq(partners.id, partner.id)))[0];

describe('the erasure of a partner owner', () => {
  it('is refused while the partner has a balance, and changes nothing', async () => {
    await t.db.insert(ledger).values(line('share', 500));
    await expect(erase()).rejects.toMatchObject({ code: 'partners.erase.balance' });
    expect(await rowNow()).toMatchObject({ status: 'active', payoutAddress: WALLET });
  });

  it('is refused while a payment waits for a rate, and goes on when the partner is removed', async () => {
    await t.db.insert(unearned).values({ tenantId: TENANT, partnerId: partner.id, userId: owner, paymentId: 'p1', amountMinor: 500n, currency: 'GBP', baseKind: 'net', priceMinor: 500n, reason: 'no_rate', settledAt: at });
    await expect(erase()).rejects.toMatchObject({ code: 'partners.erase.waiting' });
    await t.db.update(partners).set({ status: 'removed' }).where(eq(partners.id, partner.id));
    await erase();
    expect(await rowNow()).toMatchObject({ payoutAddress: null });
  });

  it('is refused while a payout is open', async () => {
    await t.db.insert(payouts).values(payout('pending'));
    await expect(erase()).rejects.toMatchObject({ code: 'partners.erase.payout' });
  });

  it('pauses the partner and wipes the wallet in the partner, its terms and its payouts', async () => {
    await t.db.insert(ledger).values([line('share', 500), line('settlement', -500)]);
    await t.db.insert(payouts).values(payout('paid'));
    await erase();
    await erase();
    expect(await rowNow()).toMatchObject({ status: 'inactive', payoutAddress: null, payoutRail: null });
    expect((await t.db.select().from(termsHistory)).map((v) => [v.payoutRail, v.payoutAddress])).toEqual([[null, null]]);
    expect((await t.db.select().from(payouts))[0]?.address).not.toContain('a1a1');
  });

  it('leaves the partner of another owner as it is', async () => {
    const other = await t.partner((await t.signUp('other')).userId, 'other');
    await erase();
    expect((await t.db.select().from(partners).where(eq(partners.id, other.id)))[0]?.status).toBe('active');
  });
});

it('exports the partner, the wallet and the payouts of an owner', async () => {
  await t.db.insert(payouts).values(payout('paid'));
  const out = await t.app.get(USER_DATA_SERVICE).exportUser(owner);
  expect(out.modules['partners']).toMatchObject({ partners: [{ slug: 'acme', payoutAddress: WALLET }], payouts: [{ amountMinor: 500, address: WALLET }] });
});

it('gives a referred user nothing from the partner side', async () => {
  const friend = (await t.signUp('friend')).userId;
  await t.db.insert(ledger).values(line('share', 500, friend));
  await t.db.insert(unearned).values({ tenantId: TENANT, partnerId: partner.id, userId: friend, paymentId: 'p1', amountMinor: 500n, currency: 'GBP', baseKind: 'net', priceMinor: 500n, reason: 'no_rate', settledAt: at });
  const out = await t.app.get(USER_DATA_SERVICE).exportUser(friend);
  expect(Object.keys(out.tables).filter((name) => /ledger|unearned/.test(name))).toEqual([]);
  expect(out.modules['partners']).toEqual({ partners: [], terms: [], payouts: [] });
});
