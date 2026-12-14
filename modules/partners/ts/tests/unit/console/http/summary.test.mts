// The partner summary of the operator dashboard: the claims through partner links in the range, the
// confirmed ones, the earned lines per currency and the sum of every ledger line.
import { claims } from '@launchwrighthq/referrals/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../../src/index.mts';
import { ledger } from '../../../../src/schema.mts';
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

async function claim(state: string, partnerLink: boolean, at: Date): Promise<void> {
  const invitee = (await t.signUp(`invitee-${state}-${at.getTime()}-${partnerLink}`)).userId;
  await t.db.insert(claims).values({ tenantId: TENANT, inviterId: partner.ownerId, inviteeId: invitee, linkToken: `t-${invitee.slice(0, 8)}`, partnerLinkId: partnerLink ? invitee : null, state, claimedAt: at });
}

const line = (kind: string, amountMinor: number, currency: string, earnedAt: Date) => ({ tenantId: TENANT, partnerId: partner.id, kind, amountMinor, currency, earnedAt, availableAt: earnedAt });

describe('GET /v1/console/partners-summary', () => {
  it('sums the claims, the earnings of the range and every line owed', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 40 * DAY_MS);
    await claim('confirmed', true, now);
    await claim('pending', true, now);
    await claim('confirmed', true, old);
    await claim('confirmed', false, now);
    await t.db.insert(ledger).values([line('share', 1000, 'USD', now), line('cpa', 500, 'EUR', now), line('share', 700, 'USD', old), line('settlement', -700, 'USD', now)]);
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.read']);
    const res = await t.call('/v1/console/partners-summary?range=30d', { token: op.token });
    expect(await res.json()).toEqual({
      claims: 2,
      confirmed: 1,
      earned: [
        { currency: 'EUR', minor: 500 },
        { currency: 'USD', minor: 1000 },
      ],
      owed: [
        { currency: 'EUR', minor: 500 },
        { currency: 'USD', minor: 1000 },
      ],
    });
  });

  it('answers 403 to an operator without partners.read', async () => {
    const op = await t.signUp('operator');
    await t.grant(op.userId, ['partners.login_as']);
    expect((await t.call('/v1/console/partners-summary', { token: op.token })).status).toBe(403);
  });
});
