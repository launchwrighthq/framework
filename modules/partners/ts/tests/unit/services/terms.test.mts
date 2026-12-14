// TermsService on PGlite: each change writes a version with the time it takes force, the version
// in force at a moment is the newest one at or before it, and a bad term is refused.
import { AUDIT } from '@launchwrighthq/audit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/index.mts';
import { type MoneyApp, moneyApp, operatorActor, services } from '../../support/money.mts';
import { TENANT } from '../../support/app.mts';

let t: MoneyApp;
let partner: PartnerRow;
const op = operatorActor('operator-1');
const HOUR = 3_600_000;

beforeEach(async () => {
  t = await moneyApp();
  partner = await t.partner((await t.signUp('owner')).userId);
});

afterEach(async () => {
  await t.close();
});

describe('TermsService.set', () => {
  it('writes the partner row and a version that takes force now', async () => {
    const v = await services(t).terms.set(partner, { model: 'share', shareBp: 2_500, payoutDays: 14 }, op, { reason: 'launch deal' });
    expect(v).toMatchObject({ model: 'share', shareBp: 2_500, payoutDays: 14, actorId: 'operator-1', reason: 'launch deal', effectiveFrom: t.clock.date() });
    expect(await services(t).terms.current(partner)).toMatchObject({ model: 'share', shareBp: 2_500, payoutDays: 14 });
    const audit = await t.app.get(AUDIT).query({ tenantId: TENANT, action: 'partners.terms.set', limit: 5 });
    expect(audit.rows[0]).toMatchObject({ actorId: 'operator-1', after: { model: 'share', shareBp: 2_500 } });
  });

  it('writes no version when the terms stay the same', async () => {
    const first = await services(t).terms.set(partner, { model: 'cpa', goalPrices: { '1': 300 } }, op);
    await t.clock.advance(HOUR);
    const again = await services(t).terms.set(partner, { model: 'cpa', goalPrices: { '1': 300 } }, op);
    expect(again.id).toBe(first.id);
    expect(await services(t).terms.history(partner.id)).toHaveLength(1);
  });

  it('refuses a short wait, a share above 100 percent and a wallet of another network', async () => {
    const terms = services(t).terms;
    await expect(terms.set(partner, { payoutDays: 6 }, op)).rejects.toMatchObject({ status: 400, code: 'partners.terms.invalid', context: { field: 'payoutDays' } });
    await expect(terms.set(partner, { shareBp: 10_001 }, op)).rejects.toMatchObject({ code: 'partners.terms.invalid', context: { field: 'shareBp' } });
    await expect(terms.set(partner, { rail: 'usdc_solana', address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' }, op)).rejects.toMatchObject({ code: 'partners.wallet.address' });
    await expect(terms.set(partner, { rail: 'usdt_trc20', address: null }, op)).rejects.toMatchObject({ context: { field: 'rail' } });
    expect(await terms.history(partner.id)).toEqual([]);
  });

  it('drops a goal price of 0, so that goal earns nothing', async () => {
    const v = await services(t).terms.set(partner, { model: 'cpa', goalPrices: { '2': 0, '1': 450 } }, op);
    expect(v.goalPrices).toEqual({ '1': 450 });
  });
});

describe('TermsService.inForce', () => {
  it('gives the newest version at or before a moment, and null before the first', async () => {
    const terms = services(t).terms;
    const before = t.clock.date();
    await t.clock.advance(HOUR);
    const v1 = await terms.set(partner, { model: 'share', shareBp: 1_000 }, op);
    await t.clock.advance(HOUR);
    const v2 = await terms.set(partner, { shareBp: 3_000 }, op);
    expect(await terms.inForce(t.db, partner.id, before)).toBeNull();
    expect((await terms.inForce(t.db, partner.id, v1.effectiveFrom))?.id).toBe(v1.id);
    expect((await terms.inForce(t.db, partner.id, new Date(v2.effectiveFrom.getTime() - 1)))?.shareBp).toBe(1_000);
    expect((await terms.inForce(t.db, partner.id, t.clock.date()))?.shareBp).toBe(3_000);
  });
});
