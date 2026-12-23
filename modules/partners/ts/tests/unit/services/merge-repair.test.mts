// The repair of accounts that merged before `partners` had a fold hook, and `lw partners repair`. The
// old merges are written as rows: a closed user, its done merge, and partner rows that still name it.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@launchwrighthq/audit';
import { ACCOUNT_MERGER } from '@launchwrighthq/auth';
import { merges, users } from '@launchwrighthq/auth/schema';
import { createTables } from '@launchwrighthq/db/testing';
import { LaunchwrightError, provider } from '@launchwrighthq/kernel';
import { orders, payments, paymentsProvider, paymentsTables } from '@launchwrighthq/payments';
import { claims } from '@launchwrighthq/referrals/schema';
import { fakeClock } from '@launchwrighthq/testing';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { partnersCommand } from '../../../src/commands/partners.command.mts';
import { browserIds, facts, ledger, partners, type PartnerRow, unearned } from '../../../src/schema.mts';
import { runReconcile } from '../../../src/jobs/reconcile.job.mts';
import { runLedger } from '../../../src/services/ledger-job.mts';
import { PARTNER_LEDGER, PARTNER_LEDGER_RATES, PARTNER_PAYMENT_FEED, PARTNER_TERMS } from '../../../src/services/payouts-setup.mts';
import { PARTNER_FACT_HOOKS, PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import { type PartnersApp, partnersApp, SYSTEM, TENANT } from '../../support/app.mts';

const at = (day: number): Date => new Date(Date.UTC(2026, 10, day));

/** One EUR is two USD, and no other currency has a rate. */
const rates = provider({
  name: 'test-rates',
  requires: ['partners'],
  register(app) {
    app.instance(PARTNER_LEDGER_RATES, {
      async exchange(minor, from, _to, day) {
        if (from !== 'EUR') throw new LaunchwrightError('payments.fx.no_rate', `no rate of ${from}`);
        return { minor: Number(minor) * 2, rate: '2', day, source: 'test' };
      },
    });
  },
});

let t: PartnersApp;
let clock: ReturnType<typeof fakeClock>;
let out: string[];
let err: string[];
let owner: string;
let closed: string;
let kept: string;
let partner: PartnerRow;
let linkId: string;

beforeEach(async () => {
  clock = fakeClock('2026-11-01T00:00:00Z');
  t = await partnersApp({ clock, providers: [paymentsProvider, rates] });
  await createTables(t.db, paymentsTables);
  owner = (await t.signUp('owner')).userId;
  closed = (await t.signUp('closed')).userId;
  kept = (await t.signUp('kept')).userId;
  partner = await t.partner(owner);
  await t.app.get(PARTNER_TERMS).set(partner, { model: 'share', shareBp: 2_000 }, SYSTEM);
  linkId = (await t.app.get(PARTNER_LINKS).create(partner, { name: 'Link' }, { ...SYSTEM, userId: owner })).id;
  clock.set('2026-12-20T00:00:00Z');
  [out, err] = [[], []];
});
afterEach(async () => {
  await t.close();
});

const run = (...args: string[]) => {
  [out, err] = [[], []];
  return partnersCommand.run(['repair', ...args], { app: t.app, out: (l) => out.push(l), err: (l) => err.push(l) });
};

/** Closes `from` as a merge did that moved no partner row. */
async function mergeBefore(from: string, into: string, day: number): Promise<void> {
  await t.db.update(users).set({ status: 'merged', mergedIntoId: into }).where(eq(users.id, from));
  const plan = {} as (typeof merges.$inferInsert)['plan'];
  await t.db.insert(merges).values({ tenantId: TENANT, fromUserId: from, intoUserId: into, origin: 'link', actor: 'system', plan, state: 'done', startedAt: at(day), finishedAt: at(day) });
}

const claim = (inviteeId: string, day = 5, inviterId = owner) =>
  t.db.insert(claims).values({ tenantId: TENANT, inviterId, inviteeId, linkToken: `p-${inviteeId.slice(0, 8)}`, partnerLinkId: linkId, state: 'confirmed', claimedAt: at(day) });

/** A settled payment of a user, as `payments` holds it. */
async function paid(userId: string, minor: bigint, day: number, extra: Partial<typeof payments.$inferInsert> = {}): Promise<string> {
  const [orderId, id] = [randomUUID(), randomUUID()];
  const currency = extra.currency ?? 'USD';
  await t.db.insert(orders).values({ id: orderId, tenantId: TENANT, subjectType: 'user', subjectId: userId, state: 'paid', driver: 'fake', amount: minor, currency, title: 'Pack', paidPaymentId: id, paidAt: at(day) });
  await t.db.insert(payments).values({ id, tenantId: TENANT, orderId, driver: 'fake', providerRef: `ref-${id}`, state: 'succeeded', amount: minor, received: minor, settledAt: at(day), updatedAt: at(day), ...extra, currency });
  return id;
}

const lines = async () => (await t.db.select().from(ledger).orderBy(asc(ledger.createdAt), asc(ledger.id))).map((l) => [l.kind, l.paymentId, l.amountMinor, l.userId]);
const fact = (userId: string) => ({ tenantId: TENANT, partnerId: partner.id, userId, kind: 'user.registered', subject: '', createdAt: at(5) });
const audits = async (action: string) => (await t.db.select().from(auditLog).where(eq(auditLog.action, action))).length;

/** The user came through the closed account, merged, and then paid on the kept one. */
async function lostUser(): Promise<string> {
  await claim(closed);
  await t.db.insert(facts).values(fact(closed));
  await mergeBefore(closed, kept, 10);
  return paid(kept, 1_000n, 12);
}

describe('lw partners repair', () => {
  it('lists the rows of a closed account and the payment that earned nothing, and changes nothing', async () => {
    const id = await lostUser();
    expect(await run()).toBe(0);
    expect(err).toEqual([]);
    expect(out).toEqual([
      '1 closed accounts with rows',
      `  account ${closed} -> ${kept}: 1 facts, 1 referral claims`,
      '1 payments that earned nothing, amounts in minor units before refunds',
      `  payment ${id} of 2026-11-12, partner acme: 1000 USD, share 200 USD (a merge of accounts, needs --move first)`,
      'nothing was changed: --move moves the rows, --pay --confirm adds the lines',
    ]);
    expect((await t.db.select().from(facts)).map((f) => f.userId)).toEqual([closed]);
    expect((await t.db.select().from(claims)).map((c) => c.inviteeId)).toEqual([closed]);
    expect(await lines()).toEqual([]);
  });

  it('finds the browser ids of a closed account and moves them', async () => {
    await mergeBefore(closed, kept, 10);
    await t.db.insert(browserIds).values({ tenantId: TENANT, visitorId: randomUUID(), userId: closed, ids: { ttp: 'tt-1' } });
    await run('--move');
    expect(out).toContain(`  account ${closed} -> ${kept}: 1 browser ids`);
    expect((await t.db.select().from(browserIds)).map((b) => b.userId)).toEqual([kept]);
  });

  it('moves the rows with --move, adds no money, and finds no row the second time', async () => {
    await lostUser();
    expect(await run('--move')).toBe(0);
    expect(out).toContain('moved the rows of 1 accounts');
    expect((await t.db.select().from(facts)).map((f) => f.userId)).toEqual([kept]);
    expect((await t.db.select().from(claims)).map((c) => c.inviteeId)).toEqual([kept]);
    expect(await lines()).toEqual([]);
    expect(await run('--move')).toBe(0);
    expect(out).toContain('0 closed accounts with rows');
    expect(await audits('partners.repair.move')).toBe(1);
  });

  it('leaves the payments before a move to --pay, also for the jobs of the ledger and the facts', async () => {
    const id = await lostUser();
    clock.set('2026-11-13T00:00:00Z');
    await run('--move');
    const feed = t.app.get(PARTNER_PAYMENT_FEED);
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    const jobs = async () => {
      const { recovered } = await runLedger(t.db, t.app.get(PARTNER_LEDGER), feed, { clock });
      return [recovered, (await runReconcile({ deliveries: { requeue: async () => 0 }, hooks, feed, clock })).payments];
    };
    expect(await jobs()).toEqual([0, 0]);
    const later = await paid(kept, 2_000n, 14);
    clock.set('2026-11-14T01:00:00Z');
    expect(await jobs()).toEqual([1, 1]);
    expect(await lines()).toEqual([['share', later, 400, kept]]);
    expect(await run('--pay', '--confirm')).toBe(0);
    expect((await lines()).map((l) => l[1]).sort()).toEqual([id, later].sort());
  });

  it('refuses --pay without --confirm and --confirm without --pay', async () => {
    const id = await lostUser();
    expect(await run('--move', '--pay')).toBe(2);
    expect(await run('--move', '--confirm')).toBe(2);
    expect(err[0]).toContain('needs --confirm');
    expect((await t.db.select().from(facts)).map((f) => f.userId)).toEqual([closed]);
    expect(await lines()).toEqual([]);
    expect(id).toBeTruthy();
  });

  it('refuses a wrong tenant id, an unknown subcommand and an unknown flag', async () => {
    expect(await run('--tenant', 'acme')).toBe(2);
    expect(await run('now')).toBe(2);
    expect(await run('--force')).toBe(2);
  });

  it('keeps to the rows and the payments of one tenant', async () => {
    await lostUser();
    expect(await run('--tenant', randomUUID())).toBe(0);
    expect(out.slice(0, 2)).toEqual(['0 closed accounts with rows', '0 payments that earned nothing, amounts in minor units before refunds']);
    await run('--tenant', TENANT);
    expect(out[0]).toBe('1 closed accounts with rows');
  });

  it('adds a payment once with both flags, less its refund', async () => {
    const id = await lostUser();
    await t.db.update(payments).set({ state: 'partially_refunded', refunded: 500n, refunds: ['re-1'], refundLog: [{ ref: 're-1', minor: '500', total: '500', at: at(13).toISOString() }], updatedAt: at(13) }).where(eq(payments.id, id));
    expect(await run('--pay', '--confirm')).toBe(0);
    expect(out).toContain('paid 0 payments, 0 wait for a rate, 1 skipped');
    expect(await run('--move', '--pay', '--confirm')).toBe(0);
    expect(out).toContain('paid 1 payments, 0 wait for a rate, 0 skipped');
    const once = [
      ['refund', id, -100, kept],
      ['share', id, 200, kept],
    ];
    expect((await lines()).sort()).toEqual(once);
    expect(await run('--move', '--pay', '--confirm')).toBe(0);
    expect(out).toContain('0 payments that earned nothing, amounts in minor units before refunds');
    expect((await lines()).sort()).toEqual(once);
    expect(await audits('partners.repair.pay')).toBe(1);
  });

  it('leaves the two people of two partners as they are, says why, and moves the other account', async () => {
    const second = (await t.signUp('second')).userId;
    await t.partner(second, 'second');
    await mergeBefore(second, owner, 9);
    await t.db.insert(facts).values(fact(closed));
    await mergeBefore(closed, kept, 10);
    await run();
    expect(out.join('\n')).toContain('(cannot move: partners.two_partners)');
    expect(await run('--move')).toBe(1);
    expect(err).toEqual([`not moved: account ${second}: partners.two_partners`]);
    expect(out).toContain('moved the rows of 1 accounts');
    const [row] = await t.db.select().from(partners).where(eq(partners.slug, 'second'));
    expect(row?.ownerId).toBe(second);
  });

  it('moves the rows of a chain of merges to the last kept account', async () => {
    const last = (await t.signUp('last')).userId;
    await t.db.insert(facts).values(fact(closed));
    await mergeBefore(closed, kept, 10);
    await mergeBefore(kept, last, 11);
    expect(await run('--move')).toBe(0);
    expect((await t.db.select().from(facts)).map((f) => f.userId)).toEqual([last]);
  });
});

describe('the reason of a payment that earned nothing', () => {
  it('names a currency, pays what has a rate and lets the rest wait', async () => {
    await claim(kept);
    const euro = await paid(kept, 1_000n, 12, { currency: 'EUR' });
    const pound = await paid(kept, 1_000n, 13, { currency: 'GBP' });
    await run();
    expect(out).toContain(`  payment ${euro} of 2026-11-12, partner acme: 1000 EUR, share 400 USD (another currency than the partner)`);
    expect(out).toContain(`  payment ${pound} of 2026-11-13, partner acme: 1000 GBP, no rate yet (another currency than the partner)`);
    expect(await run('--pay', '--confirm')).toBe(0);
    expect(out).toContain('paid 1 payments, 1 wait for a rate, 0 skipped');
    expect(await lines()).toEqual([['share', euro, 400, kept]]);
    expect((await t.db.select().from(unearned)).map((u) => [u.paymentId, u.state])).toEqual([[pound, 'waiting']]);
    await run('--pay', '--confirm');
    expect(out).toContain('paid 0 payments, 0 wait for a rate, 0 skipped');
  });

  it('names an owner change', async () => {
    await claim(kept);
    const id = await paid(kept, 1_000n, 12);
    const next = (await t.signUp('next')).userId;
    await t.db.update(partners).set({ ownerId: next }).where(eq(partners.id, partner.id));
    expect(await run('--pay', '--confirm')).toBe(0);
    expect(err).toEqual([]);
    expect(out).toContain(`  payment ${id} of 2026-11-12, partner acme: 1000 USD, share 200 USD (the partner changed its owner)`);
    expect(out).toContain('paid 1 payments, 0 wait for a rate, 0 skipped');
    expect(await lines()).toEqual([['share', id, 200, kept]]);
  });

  it('pays a payment that is older than the merge only by its id', async () => {
    await claim(closed);
    await mergeBefore(closed, kept, 10);
    const id = await paid(kept, 1_000n, 8);
    const other = await paid(kept, 3_000n, 9);
    expect(await run('--move', '--pay', '--confirm')).toBe(0);
    expect(out).toContain(`  payment ${id} of 2026-11-08, partner acme: 1000 USD, share 200 USD (a merge of accounts, older than a merge of its user: check it, then name it with --payment)`);
    expect(out).toContain('paid 0 payments, 0 wait for a rate, 2 skipped');
    expect(await lines()).toEqual([]);
    expect(await run('--payment', id, '--pay', '--confirm')).toBe(0);
    expect(out).toContain('paid 1 payments, 0 wait for a rate, 0 skipped');
    expect(out.join()).not.toContain(other);
    expect(await lines()).toEqual([['share', id, 200, kept]]);
  });

  it('names the currency of a payment that is also older than a merge', async () => {
    await claim(closed);
    await mergeBefore(closed, kept, 10);
    const id = await paid(kept, 1_000n, 8, { currency: 'EUR' });
    await run();
    expect(out).toContain(`  payment ${id} of 2026-11-08, partner acme: 1000 EUR, share 400 USD (another currency than the partner, older than a merge of its user: check it, then name it with --payment, needs --move first)`);
  });

  it('refuses a payment that is not in the list, a wrong payment id, and --payment with --move', async () => {
    expect(await run('--payment', randomUUID(), '--pay', '--confirm')).toBe(1);
    expect(err.join()).toContain('is not in the list');
    expect(await run('--payment', 'p1')).toBe(2);
    expect(await run('--payment', randomUUID(), '--move')).toBe(2);
  });

  it('counts a payment with no known reason, and leaves out what earns nothing by the rules', async () => {
    await claim(kept);
    await paid(kept, 1_000n, 12);
    await paid(kept, 1_000n, 4);
    await paid(kept, 1_000n, 12, { state: 'refunded', refunded: 1_000n });
    await paid(kept, 1_000n, 12, { received: 0n });
    await paid(owner, 1_000n, 12);
    await run('--pay', '--confirm');
    expect(out).toContain('0 payments that earned nothing, amounts in minor units before refunds');
    expect(out).toContain('1 more payments miss a share for another reason, the repair leaves them');
    expect(await lines()).toEqual([]);
  });
});

it('reads no payment in an app without the payments module', async () => {
  const bare = await partnersApp({ clock });
  try {
    const said: string[] = [];
    expect(await partnersCommand.run(['repair'], { app: bare.app, out: (l) => said.push(l), err: (l) => said.push(l) })).toBe(0);
    expect(said[1]).toBe('the app runs no payments module, so no payment was read');
  } finally {
    await bare.close();
  }
});

it('earns from a payment after a merge through the merger, and leaves nothing for the repair', async () => {
  await claim(closed);
  await t.db.insert(facts).values(fact(closed));
  await t.app.get(ACCOUNT_MERGER).merge({ tenantId: TENANT, from: closed, into: kept, origin: 'console', actor: 'system' });
  await run();
  expect(out[0]).toBe('0 closed accounts with rows');
  await t.app.get(PARTNER_LEDGER).earnShare({ tenantId: TENANT, paymentId: 'after', userId: kept, priceMinor: 1_000n, feeMinor: null, currency: 'USD', settledAt: at(25) });
  expect(await lines()).toEqual([['share', 'after', 200, kept]]);
});
