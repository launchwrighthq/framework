// The stat strip of the Partners page: the new partners, the claims through partner links, the
// confirmed ones and the earnings of the last 30 days and of the 30 days before.
import { claims } from '@launchwrighthq/referrals/schema';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../../src/index.mts';
import { ledger, partners } from '../../../../src/schema.mts';
import { type PartnersApp, partnersApp, TENANT } from '../../../support/app.mts';

let t: PartnersApp;
let partner: PartnerRow;
beforeEach(async () => {
  t = await partnersApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});
afterEach(async () => {
  await t.close();
});

const DAY_MS = 86_400_000;
const daysAgo = (n: number): Date => new Date(Date.now() - n * DAY_MS);

async function claim(state: string, at: Date): Promise<void> {
  const invitee = (await t.signUp(`invitee-${state}-${at.getTime()}`)).userId;
  await t.db.insert(claims).values({ tenantId: TENANT, inviterId: partner.ownerId, inviteeId: invitee, linkToken: `t-${invitee.slice(0, 8)}`, partnerLinkId: invitee, state, claimedAt: at });
}

const line = (amountMinor: number, currency: string, earnedAt: Date) => ({ tenantId: TENANT, partnerId: partner.id, kind: 'cpa', amountMinor, currency, earnedAt, availableAt: earnedAt });

describe('GET /v1/console/partners-figures', () => {
  it('counts the program of the last 30 days and of the 30 days before', async () => {
    const older = await t.partner((await t.signUp('older')).userId, 'older');
    await t.db.update(partners).set({ createdAt: daysAgo(40), status: 'inactive' }).where(eq(partners.id, older.id));
    await claim('confirmed', daysAgo(2));
    await claim('pending', daysAgo(5));
    await claim('confirmed', daysAgo(35));
    await claim('confirmed', daysAgo(70));
    await t.db.insert(ledger).values([line(2500, 'USD', daysAgo(1)), line(900, 'EUR', daysAgo(3)), line(2000, 'USD', daysAgo(45)), line(700, 'USD', daysAgo(65))]);
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.read']);
    const res = await t.call('/v1/console/partners-figures', { token: op.token });
    expect(await res.json()).toEqual({
      days: 30,
      active: 1,
      current: {
        partners: 1,
        claims: 2,
        confirmed: 1,
        earned: [
          { currency: 'EUR', minor: 900 },
          { currency: 'USD', minor: 2500 },
        ],
      },
      prior: { partners: 1, claims: 1, confirmed: 1, earned: [{ currency: 'USD', minor: 2000 }] },
    });
  });

  it('answers 403 to an operator without partners.read', async () => {
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.login_as']);
    expect((await t.call('/v1/console/partners-figures', { token: op.token })).status).toBe(403);
  });
});
