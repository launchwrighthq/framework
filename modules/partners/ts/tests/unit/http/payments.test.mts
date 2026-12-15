// The twin route of the Payments page: the payments switch of the partner gates the member route,
// and the tiles count the refunded payments of the range.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_SIGN_IN, type PartnerRow, partners } from '../../../src/index.mts';
import { ledger } from '../../../src/schema.mts';
import type { SettledLike } from '../../../src/services/facts-hooks.mts';
import { PARTNER_FACT_HOOKS, PAYMENT_LABELS } from '../../../src/services/registries-tokens.mts';
import { type Jar, tokenOf } from '../../support/app.mts';
import { type GrowthApp, growthApp, PARTNER_HOST, TENANT } from '../../support/growth.mts';

let t: GrowthApp;
let partner: PartnerRow;
let owner: { userId: string; token: string };
beforeEach(async () => {
  t = await growthApp();
  owner = await t.signUp('owner');
  partner = await t.partner(owner.userId);
});
afterEach(async () => {
  await t.close();
});

async function session(): Promise<Jar> {
  return (await t.enter(tokenOf((await t.app.get(PARTNER_SIGN_IN).forUser(TENANT, owner.userId)).url))).jar;
}

const pay = (userId: string, paymentId: string, extra: Partial<SettledLike> = {}) =>
  t.app.get(PARTNER_FACT_HOOKS).paid(
    TENANT,
    { paymentId, orderId: `o-${paymentId}`, driver: 'fake', amount: { currency: 'USD', minor: '1200' }, subject: { type: 'user', id: userId }, mode: 'payment', duplicate: false, renewal: false, trial: false, ...extra },
    new Date('2026-12-13T10:00:00Z'),
  );

describe('GET /v1/partner-console/payments', () => {
  it('answers 404 to the member while the payments switch is off', async () => {
    expect((await t.call('/v1/partner-console/payments', { host: PARTNER_HOST, jar: await session() })).status).toBe(404);
  });

  it('gives the tiles and the rows with the label of the product', async () => {
    await t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
    t.app.get(PAYMENT_LABELS).register({ name: 'plans', labels: async (_ctx, list) => new Map(list.filter((p) => p.paymentId === 'p1').map((p) => [p.paymentId, 'Yearly plan'])) });
    const link = await t.link(partner);
    const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
    await pay(userId, 'p1');
    await pay(userId, 'p2', { renewal: true, mode: 'subscription' });
    const body = await (await t.call('/v1/partner-console/payments?range=all', { host: PARTNER_HOST, jar: await session() })).json();
    expect(body.tiles).toEqual({ payments: 2, payingUsers: 1, renewals: 1, amountMinor: 2400, refundedMinor: 0, currency: 'USD' });
    expect(body.rows.map((r: { paymentId: string; label: string }) => [r.paymentId, r.label]).sort()).toEqual([
      ['p1', 'Yearly plan'],
      ['p2', 'Renewal'],
    ]);
  });

  // No ledger line exists under these payout models: the figure comes from the refund facts alone.
  it.each([['off'], ['cpa']])('sums the refunded payments of the range for a partner with payouts %s', async (payoutModel) => {
    await t.db.update(partners).set({ paymentsVisible: true, payoutModel }).where(eq(partners.id, partner.id));
    const link = await t.link(partner);
    const userId = await t.join('friend', (await t.arrive(`/?ref=${link.token}`)).cookie);
    await pay(userId, 'p1');
    await pay(userId, 'p2', { amount: { currency: 'USD', minor: '900' } });
    await t.app.get(PARTNER_FACT_HOOKS).refunded(TENANT, 'p2', 'refund', new Date('2026-12-14T10:00:00Z'));
    const body = await (await t.call('/v1/partner-console/payments?range=all', { host: PARTNER_HOST, jar: await session() })).json();
    expect(body.tiles).toMatchObject({ payments: 2, amountMinor: 2100, refundedMinor: 900 });
    expect(await t.db.select().from(ledger).where(eq(ledger.partnerId, partner.id))).toEqual([]);
  });
});
