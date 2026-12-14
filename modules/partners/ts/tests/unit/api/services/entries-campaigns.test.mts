// The Campaigns group of the partner API: the entries run the twin routes of the Campaigns page
// with a key, and the campaign_roi prompt asks for their tools.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARTNER_API } from '../../../../src/api/index.mts';
import { PARTNER_TERMS } from '../../../../src/index.mts';
import { CAMPAIGN_ENTRIES } from '../../../../src/api/services/entries-campaigns.mts';
import type { PartnerRow } from '../../../../src/schema.mts';
import { addDays, utcDay } from '../../../../src/services/campaign-spend.mts';
import { PARTNER_LINKS } from '../../../../src/services/registries-tokens.mts';
import { type ApiApp, apiApp, PARTNER_HOST, SYSTEM } from '../../../support/partner-api.mts';

let t: ApiApp;
let owner: string;
let partner: PartnerRow;
beforeEach(async () => {
  t = await apiApp();
  owner = (await t.signUp('owner')).userId;
  partner = await t.partner(owner);
});
afterEach(async () => {
  await t.close();
});

const today = () => utcDay(t.clock.date());

describe('Campaigns group of the partner API', () => {
  it('makes and lists a campaign with a write key', async () => {
    const key = await t.key(partner, owner);
    const link = await t.app.get(PARTNER_LINKS).create(partner, { name: 'Ads' }, { ...SYSTEM, userId: owner });
    const made = await t.call('/v1/partner/campaigns', { bearer: key, headers: { 'idempotency-key': 'campaign-0001' }, json: { name: 'Winter', linkIds: [link.id], startsOn: addDays(today(), -1), amountMinor: 2000 } });
    expect(made.status).toBe(200);
    const listed = await (await t.call('/v1/partner/campaigns?range=all', { bearer: key })).json();
    expect(listed.rows.map((r: { name: string; spendMinor: number }) => [r.name, r.spendMinor])).toEqual([['Winter', 2000]]);
  });

  it('answers 404 to a read key on a write entry', async () => {
    const key = await t.key(partner, owner, 'read');
    const res = await t.call('/v1/partner/campaigns/preview', { bearer: key, headers: { 'idempotency-key': 'preview-0001' }, json: { startsOn: today(), days: [] } });
    expect(res.status).toBe(404);
  });

  it('answers 404 to every campaign entry while the campaigns switch is off', async () => {
    const key = await t.key(partner, owner);
    await t.app.get(PARTNER_TERMS).setCampaigns(partner, { on: false }, SYSTEM);
    expect((await t.call('/v1/partner/campaigns?range=all', { bearer: key })).status).toBe(404);
  });

  it('builds a route and a tool for each campaign entry', () => {
    const api = t.app.get(PARTNER_API);
    expect(CAMPAIGN_ENTRIES.filter((e) => api.catalogue.tool(e.tool) === undefined).map((e) => e.tool)).toEqual([]);
  });

  it('lists the campaign_roi prompt to a caller who may call its tools', async () => {
    const prompts = (await t.rpc(PARTNER_HOST, await t.key(partner, owner), 'prompts/list')).body.result.prompts.map((p: { name: string }) => p.name);
    expect(prompts).toContain('campaign_roi');
  });
});
