// The confirmations of the two-step writes: a code spends once, and a preview admits a save of the
// same body for 10 minutes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIRMATION_MS, type ConfirmationKey, PARTNER_API_CONFIRMATIONS } from '../../../../src/api/index.mts';
import { type ApiApp, apiApp } from '../../../support/partner-api.mts';

let t: ApiApp;
let k: ConfirmationKey;
beforeEach(async () => {
  t = await apiApp();
  const owner = (await t.signUp('owner')).userId;
  k = { partner: await t.partner(owner), personId: owner, tool: 'spend_preview' };
});
afterEach(async () => {
  await t.close();
});

describe('ApiConfirmations', () => {
  it('gives the payload of a code once', async () => {
    const c = t.app.get(PARTNER_API_CONFIRMATIONS);
    const { code } = await c.issue(k, { amountMinor: 500 });
    expect([await c.spend(k, code), await c.spend(k, code)]).toEqual([{ amountMinor: 500 }, null]);
  });

  it('binds a code to its tool', async () => {
    const c = t.app.get(PARTNER_API_CONFIRMATIONS);
    const { code } = await c.issue(k, {});
    expect(await c.spend({ ...k, tool: 'other_tool' }, code)).toBeNull();
  });

  it('admits a save of the previewed body until the preview ends', async () => {
    const c = t.app.get(PARTNER_API_CONFIRMATIONS);
    const body = { days: [{ day: '2026-03-01', spendMinor: 1200 }] };
    await c.remember(k, body);
    expect([await c.seen(k, body), await c.seen(k, { days: [] })]).toEqual([true, false]);
    await t.clock.advance(CONFIRMATION_MS);
    expect(await c.seen(k, body)).toBe(false);
  });

  it('prunes the rows that ended before a time', async () => {
    const c = t.app.get(PARTNER_API_CONFIRMATIONS);
    await c.issue(k, {});
    await t.clock.advance(CONFIRMATION_MS);
    expect(await c.prune(t.clock.date())).toBe(1);
  });
});
