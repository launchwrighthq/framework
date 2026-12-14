// The figures of every partner for the operator: claims through the links of each partner, earned
// in the range, owed now and paid in the range, one row per partner and the sums of the rows.
import { claims } from '@launchwrighthq/referrals/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../../src/index.mts';
import { ledger, payouts } from '../../../../src/schema.mts';
import { type GrowthApp, growthApp, TENANT } from '../../../support/growth.mts';

let t: GrowthApp;
let acme: PartnerRow;
let beta: PartnerRow;
beforeEach(async () => {
  t = await growthApp();
  acme = await t.partner((await t.signUp('owner-acme')).userId, 'acme');
  beta = await t.partner((await t.signUp('owner-beta')).userId, 'beta');
});
afterEach(async () => {
  await t.close();
});

const DAY_MS = 86_400_000;
const now = new Date();
const old = new Date(now.getTime() - 40 * DAY_MS);

async function claim(partner: PartnerRow, state: string, at: Date): Promise<void> {
  const link = await t.link(partner);
  const invitee = (await t.signUp(`invitee-${link.id}`)).userId;
  await t.db.insert(claims).values({ tenantId: TENANT, inviterId: partner.ownerId, inviteeId: invitee, linkToken: link.token, partnerLinkId: link.id, state, claimedAt: at });
}

const line = (p: PartnerRow, kind: string, amountMinor: number, currency: string, earnedAt: Date) => ({ tenantId: TENANT, partnerId: p.id, kind, amountMinor, currency, earnedAt, availableAt: earnedAt });
const payout = (p: PartnerRow, amountMinor: number, state: string, decidedAt: Date) => ({
  tenantId: TENANT,
  partnerId: p.id,
  amountMinor,
  currency: 'USD',
  rail: 'usdt-trc20',
  address: 'T0000000000000000000000000000000',
  state,
  requestedBy: p.ownerId,
  requestedAt: decidedAt,
  decidedAt,
});

async function seed(): Promise<void> {
  await claim(acme, 'confirmed', now);
  await claim(acme, 'pending', now);
  await claim(beta, 'confirmed', now);
  await claim(beta, 'confirmed', old);
  await t.db.insert(ledger).values([line(acme, 'share', 1000, 'USD', now), line(acme, 'settlement', -600, 'USD', now), line(beta, 'cpa', 500, 'EUR', now), line(beta, 'share', 700, 'EUR', old)]);
  await t.db.insert(payouts).values([payout(acme, 600, 'paid', now), payout(beta, 300, 'rejected', now)]);
}

async function operator(): Promise<string> {
  const op = await t.signUp('operator');
  await t.grant(op.userId, ['partners.read']);
  return op.token;
}

describe('GET /v1/console/partners-totals', () => {
  it('gives each partner its figures of the range and the sums over the partners', async () => {
    await seed();
    const body = await (await t.call('/v1/console/partners-totals?range=30d', { token: await operator() })).json();
    expect(body.partners).toEqual([
      { slug: 'acme', name: acme.name, status: 'active', claims: 2, confirmed: 1, earned: [{ currency: 'USD', minor: 1000 }], owed: [{ currency: 'USD', minor: 400 }], paid: [{ currency: 'USD', minor: 600 }] },
      { slug: 'beta', name: beta.name, status: 'active', claims: 1, confirmed: 1, earned: [{ currency: 'EUR', minor: 500 }], owed: [{ currency: 'EUR', minor: 1200 }], paid: [] },
    ]);
    expect({ claims: body.claims, confirmed: body.confirmed, earned: body.earned, owed: body.owed, paid: body.paid }).toEqual({
      claims: 3,
      confirmed: 2,
      earned: [
        { currency: 'EUR', minor: 500 },
        { currency: 'USD', minor: 1000 },
      ],
      owed: [
        { currency: 'EUR', minor: 1200 },
        { currency: 'USD', minor: 400 },
      ],
      paid: [{ currency: 'USD', minor: 600 }],
    });
  });

  it('counts every claim and payout with the range all', async () => {
    await seed();
    const body = await (await t.call('/v1/console/partners-totals?range=all', { token: await operator() })).json();
    expect([body.claims, body.confirmed]).toEqual([4, 3]);
  });

  it('answers 403 to an operator without partners.read', async () => {
    const op = await t.signUp('operator-sign-in');
    await t.grant(op.userId, ['partners.login_as']);
    expect((await t.call('/v1/console/partners-totals', { token: op.token })).status).toBe(403);
  });
});
