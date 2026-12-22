// The two-step payout request of the partner API: prepare quotes the request and gives a one-time
// code; confirm spends the code once and files the request for the quoted amount.
import { claims } from '@launchwrighthq/referrals/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIRMATION_MS } from '../../../../src/api/index.mts';
import type { PartnerRow } from '../../../../src/index.mts';
import { PARTNER_LEDGER, PARTNER_TERMS } from '../../../../src/services/payouts-setup.mts';
import { type ApiApp, apiApp, SYSTEM, TENANT } from '../../../support/partner-api.mts';

const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const PRICE = 6_000;

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
let key: string;
let buyers = 0;

async function earn(): Promise<void> {
  const userId = (await t.signUp(`buyer-${(buyers += 1)}`)).userId;
  await t.db.insert(claims).values({ tenantId: TENANT, inviterId: owner, inviteeId: userId, linkToken: `p-${buyers}`, state: 'confirmed', claimedAt: t.clock.date() });
  await t.app.get(PARTNER_LEDGER).earnGoal({ tenantId: TENANT, partnerId: partner.id, goalNumber: 1, userId, at: t.clock.date() });
}

beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  await t.app.get(PARTNER_TERMS).set(partner, { model: 'cpa', cpaHoldDays: 0, goalPrices: { '1': PRICE }, rail: 'usdt_trc20', address: TRON, minRequestMinor: 1_000 }, SYSTEM);
  await earn();
  key = await t.key(partner, owner);
});
afterEach(async () => {
  await t.close();
});

const prepare = async (bearer = key) => (await t.call('/v1/partner/payouts/request/prepare', { bearer, method: 'POST' })).json();
const confirm = (confirmation: string, bearer = key) => t.call('/v1/partner/payouts/request/confirm', { bearer, json: { confirmation } });

describe('POST /v1/partner/payouts/request/prepare', () => {
  it('quotes the whole balance with the end of the address and a code', async () => {
    const body = await prepare();
    expect(body).toMatchObject({ amountMinor: PRICE, minimumMinor: 1_000, rail: 'usdt_trc20', addressEnd: TRON.slice(-6) });
    expect(body.expiresAt).toBe(new Date(t.clock.now() + CONFIRMATION_MS).toISOString());
    expect(JSON.stringify(body)).not.toContain(TRON);
  });
});

describe('POST /v1/partner/payouts/request/confirm', () => {
  it('files the request once for the quoted amount', async () => {
    const { confirmation } = await prepare();
    const filed = await confirm(confirmation);
    expect([filed.status, (await filed.json()).amountMinor]).toEqual([200, PRICE]);
    const again = await confirm(confirmation);
    expect([again.status, (await again.json()).error.code]).toEqual([409, 'partners.api.confirmation_invalid']);
  });

  it('refuses a code after its 10 minutes', async () => {
    const { confirmation } = await prepare();
    await t.clock.advance(CONFIRMATION_MS);
    expect((await confirm(confirmation)).status).toBe(409);
  });

  it('refuses the code of another person of the partner', async () => {
    const member = (await t.signUp('member')).userId;
    await t.member(partner, member, ['settlements.read', 'settlements.write']);
    const { confirmation } = await prepare();
    const res = await confirm(confirmation, await t.key(partner, member));
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.api.confirmation_invalid']);
  });

  it('refuses the code when the balance moved since the quote', async () => {
    const { confirmation } = await prepare();
    await earn();
    const res = await confirm(confirmation);
    expect([res.status, (await res.json()).error.code]).toEqual([409, 'partners.payout.balance_changed']);
  });
});
