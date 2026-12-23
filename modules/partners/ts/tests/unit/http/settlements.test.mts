// The Settlements page through its twin routes, and the operator side of a payout: the request
// queue and the Payouts card of the Terms tab.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNERS, type PartnerRow, partners } from '../../../src/index.mts';
import { PARTNER_HOST, TENANT } from '../../support/app.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';

const TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const TRON_TX = '4a1df4e9c4e4bd3e3a3c4ab2a7b4fe0b8d9e7c5f1a3b2c4d6e8f0a1b2c3d4e5f';

let t: MoneyApp;
let owner: string;
let partner: PartnerRow;

async function operator(leaves: string[]): Promise<string> {
  const op = await t.signUp(`operator-${leaves.join('-')}`);
  await t.grant(op.userId, leaves);
  return op.token;
}

const showPayments = () => t.db.update(partners).set({ paymentsVisible: true }).where(eq(partners.id, partner.id));
const kind = async (path: string, init: { json?: unknown; method?: string } = {}) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar: await t.session(owner), ...init });

beforeEach(async () => {
  t = await moneyApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  const { terms, ledger } = services(t);
  await terms.set(partner, { model: 'cpa', cpaHoldDays: 0, goalPrices: { '1': 6_000 }, rail: 'usdt_trc20', address: TRON, minRequestMinor: 1_000 }, operatorActor('operator-1'));
  const buyer = (await t.signUp('buyer')).userId;
  await t.claim(owner, buyer);
  await ledger.earnGoal({ tenantId: TENANT, partnerId: partner.id, goalNumber: 1, userId: buyer, at: t.clock.date() });
});

afterEach(async () => {
  await t.close();
});

describe('the settlements of a member without the payments switch', () => {
  it('hold what the partner earned and no figure of the payments', async () => {
    const { terms, ledger } = services(t);
    await terms.set((await t.app.get(PARTNERS).get(TENANT, partner.id)) as PartnerRow, { model: 'share', shareBp: 2_000 }, operatorActor('operator-1'));
    const buyer = (await t.signUp('payer')).userId;
    await t.claim(owner, buyer);
    await ledger.earnShare({ tenantId: TENANT, paymentId: 'p1', userId: buyer, priceMinor: 10_000n, feeMinor: null, currency: 'USD', settledAt: t.clock.date() });
    const body = await (await kind('/settlements?range=all&group=month')).json();
    const [row] = body.earnings.rows;
    expect(row).toMatchObject({ earnedMinor: 8_000 });
    expect(['payments' in row, 'shareBases' in body, 'waiting' in body]).toEqual([false, false, false]);
    const op = await (await t.call('/v1/console/partners/acme/settlements?range=all&group=month', { token: await operator(['partners.read']) })).json();
    expect([op.earnings.rows[0].payments, 'waiting' in op]).toEqual([1, true]);
  });
});

describe('GET /v1/partner-console/settlements', () => {
  it('gives the partner and the operator the same page', async () => {
    await showPayments();
    const own = await kind('/settlements?range=all&group=month');
    expect(own.status).toBe(200);
    const body = await own.json();
    expect(body).toMatchObject({
      visible: true,
      enabled: true,
      terms: { model: 'cpa', goalPrices: { '1': 6_000 } },
      balance: { availableMinor: 6_000, pendingMinor: 0, minimumMinor: 1_000 },
      earned: { totalMinor: 6_000 },
      wallet: { rail: 'usdt_trc20', label: 'USDT on TRC-20 (Tron)', address: TRON },
      canRequest: true,
      open: null,
      usualWaitHours: 48,
    });
    expect(body.earnings.rows).toEqual([expect.objectContaining({ goals: 1, netMinor: 6_000, availableMinor: 6_000 })]);
    const op = await t.call('/v1/console/partners/acme/settlements?range=all&group=month', { token: await operator(['partners.read']) });
    expect(await op.json()).toEqual(body);
  });

  it('keeps the earnings table inside a custom range', async () => {
    const day = t.clock.date().toISOString().slice(0, 10);
    const start = Date.parse(`${day}T00:00:00.000Z`);
    const rows = async (from: number, to: number): Promise<unknown[]> => {
      const range = `${new Date(from).toISOString()}/${new Date(to).toISOString()}`;
      const res = await kind(`/settlements?${new URLSearchParams({ earnings: range })}`);
      expect(res.status).toBe(200);
      return (await res.json()).earnings.rows;
    };
    expect(await rows(start, start + 86_400_000)).toEqual([expect.objectContaining({ start: day, netMinor: 6_000 })]);
    expect(await rows(start - 86_400_000, start)).toEqual([]);
  });
});

describe('the waiting payments and the share base of the page', () => {
  it('gives the count and the currencies of the payments without a rate, and what the shares count from', async () => {
    await showPayments();
    const { terms, ledger } = services(t);
    const buyer = (await t.signUp('subscriber')).userId;
    await t.claim(owner, buyer);
    await terms.set(partner, { model: 'share', shareBp: 2_000 }, operatorActor('operator-1'));
    const pay = (paymentId: string, currency: string, feeMinor: bigint | null) =>
      ledger.earnShare({ tenantId: TENANT, paymentId, userId: buyer, priceMinor: 1_000n, feeMinor, currency, settledAt: t.clock.date() });
    await pay('p1', 'USD', 50n);
    await pay('p2', 'USD', null);
    await pay('p3', 'EUR', null);
    await pay('p4', 'XTR', null);
    await pay('p5', 'EUR', null);
    const body = await (await kind('/settlements?range=all')).json();
    expect([body.waiting, body.shareBases]).toEqual([{ payments: 3, currencies: ['EUR', 'XTR'] }, { net: 1, price: 1 }]);
  });
});

describe('POST /v1/partner-console/settlements', () => {
  it('files a payout request for the partner and refuses one from an operator', async () => {
    const op = await t.call('/v1/console/partners/acme/settlements', { token: await operator(['partners.read']), json: {} });
    expect(op.status).toBe(403);
    const quote = await (await kind('/settlements/quote')).json();
    expect(quote).toMatchObject({ amountMinor: 6_000, rail: 'usdt_trc20', railLabel: 'USDT on TRC-20 (Tron)' });
    const res = await kind('/settlements', { json: { expectedMinor: 6_000 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ amountMinor: 6_000, state: 'pending', address: TRON });
    const again = await kind('/settlements', { json: {} });
    expect([again.status, (await again.json()).error?.code ?? null]).toEqual([409, 'partners.payout.open']);
  });
});

describe('the operator request queue', () => {
  it('lists the open payout, approves it with a hash, and the partner page shows the explorer link', async () => {
    await kind('/settlements', { json: {} });
    const token = await operator(['approvals.read', 'approvals.review', 'partners.settlement', 'partners.read']);
    const list = await (await t.call('/v1/console/partner-requests', { token })).json();
    expect(list).toMatchObject({ total: 1, rows: [{ kind: 'partners.payout', label: 'Payout', state: 'pending', partner: { slug: 'acme' } }] });
    const id = list.rows[0].id as string;
    const bad = await t.call(`/v1/console/partner-requests/${id}/approve`, { token, json: {} });
    expect(bad.status).toBe(400);
    const ok = await t.call(`/v1/console/partner-requests/${id}/approve`, { token, json: { txHash: TRON_TX, note: 'batch 7' } });
    expect(await ok.json()).toMatchObject({ state: 'approved', detail: { payout: { state: 'paid', txHash: TRON_TX } } });
    const page = await (await kind('/settlements?range=all')).json();
    expect(page.requests[0]).toMatchObject({ state: 'paid', explorerUrl: `https://tronscan.org/#/transaction/${TRON_TX}` });
    expect(page.withdrawn.minor).toBe(6_000);
    expect(page.balance.availableMinor).toBe(0);
  });

  it('hides the queue from an operator without the payout leaf', async () => {
    await kind('/settlements', { json: {} });
    const list = await (await t.call('/v1/console/partner-requests', { token: await operator(['approvals.read']) })).json();
    expect(list).toEqual({ rows: [], total: 0 });
  });

  it('refuses a partner withdraw of a payout request', async () => {
    const filed = await (await kind('/settlements', { json: {} })).json();
    const res = await kind(`/requests/${filed.requestId}/withdraw`, { json: {} });
    expect(res.status).toBe(409);
  });
});

describe('the Payouts card', () => {
  it('reads and changes the terms, and needs partners.settlement for the wallet', async () => {
    const writer = await operator(['partners.read', 'partners.write']);
    const card = await (await t.call('/v1/console/partners/acme/terms', { token: writer })).json();
    expect(card.terms).toMatchObject({ model: 'cpa', rail: 'usdt_trc20' });
    expect(card.rails.map((r: { name: string }) => r.name)).toContain('usdc_solana');
    const put = await t.call('/v1/console/partners/acme/terms', { token: writer, method: 'PUT', json: { model: 'share', shareBp: 3_000, reason: 'new deal' } });
    expect((await put.json()).versions[0]).toMatchObject({ model: 'share', shareBp: 3_000, reason: 'new deal' });
    const wallet = { rail: 'usdc_solana', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' };
    expect((await t.call('/v1/console/partners/acme/wallet', { token: writer, method: 'PUT', json: wallet })).status).toBe(403);
    const settler = await operator(['partners.settlement']);
    const set = await t.call('/v1/console/partners/acme/wallet', { token: settler, method: 'PUT', json: wallet });
    expect((await set.json()).terms).toMatchObject(wallet);
  });

  it('sets the fact kinds of the terms and refuses a kind that the app lacks', async () => {
    const writer = await operator(['partners.read', 'partners.write']);
    const card = await (await t.call('/v1/console/partners/acme/terms', { token: writer })).json();
    expect(card.factKinds.allowed).toBeNull();
    const first = card.factKinds.kinds[0].name;
    const put = await t.call('/v1/console/partners/acme/fact-kinds', { token: writer, method: 'PUT', json: { kinds: [first] } });
    expect((await put.json()).factKinds.allowed).toEqual([first]);
    const bad = await t.call('/v1/console/partners/acme/fact-kinds', { token: writer, method: 'PUT', json: { kinds: ['goal.1'] } });
    expect([bad.status, (await bad.json()).error.code]).toEqual([400, 'partners.terms.invalid']);
  });

  it('turns the campaigns switch off without a new terms version', async () => {
    const writer = await operator(['partners.read', 'partners.write']);
    const before = await (await t.call('/v1/console/partners/acme/terms', { token: writer })).json();
    expect(before.switches).toEqual({ campaigns: true, broadcasts: false });
    const put = await (await t.call('/v1/console/partners/acme/terms', { token: writer, method: 'PUT', json: { campaigns: false, reason: 'no paid traffic' } })).json();
    expect([put.switches, put.versions.length]).toEqual([{ campaigns: false, broadcasts: false }, before.versions.length]);
  });
});
