// A goal with a price through the partner API and MCP: the key of a partner owner renames the
// goal, and cannot change its condition or remove it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../../src/index.mts';
import { PARTNER_TERMS } from '../../../../src/services/payouts-setup.mts';
import { PARTNER_GOALS } from '../../../../src/services/registries-tokens.mts';
import { type ApiApp, apiApp, PARTNER_HOST, SYSTEM } from '../../../support/partner-api.mts';

let t: ApiApp;
let partner: PartnerRow;
let key: string;
beforeEach(async () => {
  t = await apiApp();
  const owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
  key = await t.key(partner, owner);
  await t.app.get(PARTNER_GOALS).create(partner, { name: 'Email', condition: { kind: 'email_added' } }, SYSTEM);
  await t.app.get(PARTNER_TERMS).set(partner, { model: 'cpa', goalPrices: { '1': 600 } }, SYSTEM);
});
afterEach(async () => {
  await t.close();
});

const stored = async () => (await t.app.get(PARTNER_GOALS).list(partner.id)).map((g) => [g.name, g.condition.kind]);

describe('a goal with a price', () => {
  it('refuses a new condition and the removal over the API and takes a new name', async () => {
    const code = async (res: Response) => [res.status, ((await res.json()) as { error?: { code: string } }).error?.code];
    expect(await code(await t.call('/v1/partner/goals/1', { bearer: key, method: 'PATCH', json: { condition: { kind: 'telegram_linked' } } }))).toEqual([409, 'partners.goal.priced']);
    expect(await code(await t.call('/v1/partner/goals/1', { bearer: key, method: 'DELETE' }))).toEqual([409, 'partners.goal.priced']);
    expect((await t.call('/v1/partner/goals/1', { bearer: key, method: 'PATCH', json: { name: 'Mail' } })).status).toBe(200);
    expect(await stored()).toEqual([['Mail', 'email_added']]);
  });

  it('refuses a new condition and the removal over MCP', async () => {
    const change = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'goals_update', arguments: { number: 1, condition: { kind: 'telegram_linked' } } });
    const removal = await t.rpc(PARTNER_HOST, key, 'tools/call', { name: 'goals_delete', arguments: { number: 1, confirm: true } });
    expect([JSON.stringify(change.body), JSON.stringify(removal.body)]).toEqual([expect.stringContaining('partners.goal.priced'), expect.stringContaining('partners.goal.priced')]);
    expect(await stored()).toEqual([['Email', 'email_added']]);
  });
});
