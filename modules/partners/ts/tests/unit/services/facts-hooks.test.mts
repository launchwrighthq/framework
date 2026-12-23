import { REFERRAL_CLAIMS } from '@launchwrighthq/referrals';
import { fakeClock } from '@launchwrighthq/testing';
import { and, asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deliveries, facts, integrations, type LinkRow, type PartnerRow, partners } from '../../../src/schema.mts';
import type { CheckoutLike, FactEnvelope, SettledLike } from '../../../src/services/facts-hooks.mts';
import { PARTNER_FACT_HOOKS, PARTNER_GOALS } from '../../../src/services/registries-tokens.mts';
import { eventsOf } from '../../support/money.mts';
import { type GrowthApp, growthApp, SYSTEM, TENANT } from '../../support/growth.mts';

const AT = new Date('2026-12-13T10:00:00Z');

let t: GrowthApp;
let partner: PartnerRow;
let link: LinkRow;
beforeEach(async () => {
  t = await growthApp({ clock: fakeClock('2026-12-13T09:00:00Z') });
  partner = await t.partner((await t.signUp('owner')).userId);
  link = await t.link(partner);
});
afterEach(async () => {
  await t.close();
});

const kindsOf = async (userId: string | null = null): Promise<string[]> => {
  const rows = await t.db
    .select({ kind: facts.kind, subject: facts.subject })
    .from(facts)
    .where(and(eq(facts.partnerId, partner.id), userId === null ? undefined : eq(facts.userId, userId)))
    .orderBy(asc(facts.createdAt), asc(facts.kind), asc(facts.subject));
  return rows.map((r) => (r.subject === '' ? r.kind : `${r.kind}:${r.subject}`));
};

const settled = (userId: string, paymentId: string, extra: Partial<SettledLike> = {}): SettledLike => ({
  paymentId,
  orderId: `order-${paymentId}`,
  driver: 'fake',
  amount: { currency: 'USD', minor: '1500' },
  subject: { type: 'user', id: userId },
  mode: 'payment',
  duplicate: false,
  renewal: false,
  trial: false,
  ...extra,
});

async function joined(subject = 'friend'): Promise<string> {
  const visitor = await t.arrive(`/?ref=${link.token}`);
  return t.join(subject, visitor.cookie);
}

describe('FactHooks link.clicked', () => {
  it('writes one click per click id, whichever visitor carries it', async () => {
    await t.arrive(`/?ref=${link.token}&c=ad-1`);
    await t.arrive(`/?ref=${link.token}&c=ad-1`);
    await t.arrive(`/?ref=${link.token}&c=ad-2`);
    expect(await kindsOf()).toEqual(['link.clicked:k:ad-1', 'link.clicked:k:ad-2']);
  });

  it('writes one click per visitor and link without a click id', async () => {
    const first = await t.arrive(`/?ref=${link.token}`);
    await t.arrive(`/?ref=${link.token}`);
    expect(await kindsOf()).toEqual(expect.arrayContaining([`link.clicked:v:${first.id}:${link.id}`]));
    expect(await kindsOf()).toHaveLength(2);
  });
});

describe('FactHooks user.registered', () => {
  it('writes the fact of a new user in the transaction of the sign-up', async () => {
    const userId = await joined();
    const [row] = await t.db.select().from(facts).where(and(eq(facts.userId, userId), eq(facts.kind, 'user.registered')));
    expect(row).toMatchObject({ partnerId: partner.id, linkId: link.id, subject: '' });
  });
});

describe('FactHooks.paid', () => {
  it('writes each payment once and the first payment once', async () => {
    const userId = await joined();
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    const at = AT;
    await hooks.paid(TENANT, settled(userId, 'p1'), at);
    await hooks.paid(TENANT, settled(userId, 'p1'), at);
    await hooks.paid(TENANT, settled(userId, 'p2'), at);
    await hooks.paid(TENANT, settled(userId, 'p3', { trial: true, amount: { currency: 'USD', minor: '0' } }), at);
    expect((await kindsOf(userId)).filter((k) => k.startsWith('user.paid'))).toEqual(['user.paid:p1', 'user.paid:p2', 'user.paid_first']);
  });

  it('meets a paid goal and confirms the pending claim of the user', async () => {
    await t.app.get(PARTNER_GOALS).create(partner, { name: 'Bought', condition: { kind: 'paid' } }, SYSTEM);
    const userId = await joined();
    await t.app.get(PARTNER_FACT_HOOKS).paid(TENANT, settled(userId, 'p1'), AT);
    expect(await kindsOf(userId)).toContain('goal.1');
    expect((await t.app.get(REFERRAL_CLAIMS).ofInvitee(TENANT, userId))?.state).toBe('confirmed');
  });

  it('writes the refund fact with the paid fact when the payment went back before it settled', async () => {
    const userId = await joined();
    await t.app.get(PARTNER_FACT_HOOKS).paid(TENANT, settled(userId, 'p1', { reversed: true }), AT);
    expect(await kindsOf(userId)).toEqual(expect.arrayContaining(['user.paid:p1', 'user.refunded:p1']));
  });

  it('writes nothing for a user of no partner', async () => {
    const other = (await t.signUp('stranger')).userId;
    await t.app.get(PARTNER_FACT_HOOKS).paid(TENANT, settled(other, 'p1'), AT);
    expect(await kindsOf(other)).toEqual([]);
  });
});

describe('FactHooks.recover', () => {
  it('writes the paid and the refunded fact of a payment as it is now, once', async () => {
    const userId = await joined();
    const usd = (minor: string) => ({ currency: 'USD', minor });
    const back = new Date(AT.getTime() + 60_000);
    const refund = { at: back, payload: { paymentId: 'p1', refundRef: 're-1', refundedTotal: usd('1500'), paymentAmount: usd('1500'), full: true } };
    const lost = { at: back, payload: { paymentId: 'p2', disputeRef: 'dp-1', state: 'lost' as const, subject: { type: 'user', id: userId } } };
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    for (let run = 0; run < 2; run += 1) {
      await hooks.recover({ tenantId: TENANT, paymentId: 'p1', settledAt: AT, settled: settled(userId, 'p1', { reversed: true }), refunds: [refund], dispute: null });
      await hooks.recover({ tenantId: TENANT, paymentId: 'p2', settledAt: AT, settled: settled(userId, 'p2', { reversed: true }), refunds: [], dispute: lost });
    }
    const rows = await t.db.select().from(facts).where(and(eq(facts.userId, userId), eq(facts.kind, 'user.refunded'))).orderBy(asc(facts.subject));
    expect(rows.map((r) => [r.subject, r.payload.via, r.createdAt])).toEqual([
      ['p1', 'refund', back],
      ['p2', 'dispute', back],
    ]);
  });
});

describe('partners.fact', () => {
  it('leaves once with each new fact', async () => {
    const userId = await joined();
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    await hooks.paid(TENANT, settled(userId, 'p1'), AT);
    await hooks.paid(TENANT, settled(userId, 'p1'), AT);
    const paid = (await eventsOf(t.db, 'partners.fact')).filter((p) => (p as { kind: string }).kind === 'user.paid');
    expect(paid).toEqual([expect.objectContaining({ partnerId: partner.id, tenantId: TENANT, userId, kind: 'user.paid', subject: 'p1', linkId: link.id, at: AT.toISOString() })]);
  });
});

const started = (userId: string, orderId: string): CheckoutLike => ({
  orderId,
  paymentId: `payment-${orderId}`,
  driver: 'fake',
  amount: { currency: 'USD', minor: '1500' },
  subject: { type: 'user', id: userId },
  mode: 'payment',
});

describe('FactHooks.checkout', () => {
  it('writes checkout.started once per order of a user of a partner', async () => {
    const userId = await joined();
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    await hooks.checkout(TENANT, started(userId, 'o1'), AT);
    await hooks.checkout(TENANT, started(userId, 'o1'), AT);
    await hooks.checkout(TENANT, started(userId, 'o2'), AT);
    expect((await kindsOf(userId)).filter((k) => k.startsWith('checkout.'))).toEqual(['checkout.started:o1', 'checkout.started:o2']);
  });

  it('writes nothing for an order of no user of a partner', async () => {
    const other = (await t.signUp('stranger')).userId;
    await t.app.get(PARTNER_FACT_HOOKS).checkout(TENANT, started(other, 'o1'), AT);
    await t.app.get(PARTNER_FACT_HOOKS).checkout(TENANT, { ...started(other, 'o2'), subject: { type: 'org', id: other } }, AT);
    expect(await kindsOf(other)).toEqual([]);
  });
});

describe('FactHooks.active', () => {
  it('writes user.returning once on a day after the day of the claim', async () => {
    const userId = await joined();
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    await hooks.active(TENANT, userId, '2026-12-13');
    await hooks.active(TENANT, userId, '2026-12-14');
    await hooks.active(TENANT, userId, '2026-12-15');
    expect((await kindsOf(userId)).filter((k) => k === 'user.returning')).toHaveLength(1);
  });
});

describe('FactHooks.content', () => {
  it('writes the first start once and each completed item once', async () => {
    const userId = await joined();
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    const event = (e: 'started' | 'completed', key: string) => hooks.content({ tenantId: TENANT, userId, event: e, target: { kind: 'podcast', key } });
    await event('started', 'p1');
    await event('started', 'p2');
    await event('completed', 'p1');
    await event('completed', 'p1');
    expect((await kindsOf(userId)).filter((k) => k.startsWith('content.'))).toEqual(['content.started_first', 'content.completed:podcast:p1']);
  });
});

describe('FactHooks.listen', () => {
  it('writes the payment facts from the outbox event of payments', async () => {
    const handlers = new Map<string, (env: FactEnvelope<unknown>) => Promise<void>>();
    const release = t.app.get(PARTNER_FACT_HOOKS).listen({
      on: (event, handler) => {
        handlers.set(event, handler as (env: FactEnvelope<unknown>) => Promise<void>);
        return () => handlers.delete(event);
      },
    });
    const userId = await joined();
    await handlers.get('payments.settled')?.({ tenant_id: TENANT, occurred_at: '2026-12-13T10:00:00Z', payload: settled(userId, 'p9') });
    await handlers.get('payments.checkout_started')?.({ tenant_id: TENANT, occurred_at: '2026-12-13T09:59:00Z', payload: started(userId, 'o9') });
    expect(await kindsOf(userId)).toEqual(expect.arrayContaining(['checkout.started:o9', 'user.paid:p9', 'user.paid_first']));
    release();
    expect(handlers.size).toBe(0);
  });

  it('writes one refund fact per payment from a full refund and a lost dispute, replays included', async () => {
    const handlers = new Map<string, (env: FactEnvelope<unknown>) => Promise<void>>();
    t.app.get(PARTNER_FACT_HOOKS).listen({
      on: (event, handler) => {
        handlers.set(event, handler as (env: FactEnvelope<unknown>) => Promise<void>);
        return () => handlers.delete(event);
      },
    });
    const userId = await joined();
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    for (const id of ['p1', 'p2', 'p3', 'p4']) await hooks.paid(TENANT, settled(userId, id), AT);
    const send = (event: string, payload: unknown) => handlers.get(event)?.({ tenant_id: TENANT, occurred_at: '2026-12-14T10:00:00Z', payload });
    await send('payments.refunded', { paymentId: 'p1', full: true });
    await send('payments.refunded', { paymentId: 'p1', full: true });
    await send('payments.disputed', { paymentId: 'p1', state: 'lost' });
    await send('payments.refunded', { paymentId: 'p2', full: false });
    await send('payments.disputed', { paymentId: 'p3', state: 'won' });
    await send('payments.disputed', { paymentId: 'p4', state: 'lost' });
    await send('payments.disputed', { paymentId: 'p4', state: 'lost' });
    const rows = await t.db.select().from(facts).where(and(eq(facts.partnerId, partner.id), eq(facts.kind, 'user.refunded'))).orderBy(asc(facts.subject));
    expect(rows.map((r) => [r.subject, r.userId, r.linkId, r.payload])).toEqual([
      ['p1', userId, link.id, { paymentId: 'p1', via: 'refund', amountMinor: 1500, currency: 'USD' }],
      ['p4', userId, link.id, { paymentId: 'p4', via: 'dispute', amountMinor: 1500, currency: 'USD' }],
    ]);
  });

  it('writes no refund fact for a payment of no partner user', async () => {
    await t.app.get(PARTNER_FACT_HOOKS).refunded(TENANT, 'p-unknown', 'refund', AT);
    expect(await t.db.select().from(facts).where(eq(facts.kind, 'user.refunded'))).toEqual([]);
  });
});

describe('FactHooks.paid and the deliveries', () => {
  it('writes one delivery for the first payment and one for each later payment', async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    const userId = await joined();
    await t.db.insert(integrations).values({ tenantId: TENANT, partnerId: partner.id, type: 'test', name: 'Test', createdBy: partner.ownerId });
    const hooks = t.app.get(PARTNER_FACT_HOOKS);
    await hooks.paid(TENANT, settled(userId, 'p1'), AT);
    await hooks.paid(TENANT, settled(userId, 'p2'), AT);
    const rows = await t.db.select({ event: deliveries.event }).from(deliveries).where(eq(deliveries.partnerId, partner.id));
    expect(rows.map((r) => r.event).sort()).toEqual(['user.paid', 'user.paid_first']);
  });
});
