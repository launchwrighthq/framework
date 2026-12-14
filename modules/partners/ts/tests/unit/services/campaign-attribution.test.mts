import { beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { lastLeadOutside, leadsOf, previewLeads } from '../../../src/services/campaign-attribution.mts';
import { ACTOR, type CampaignWorld, campaignWorld, insertClaim, insertLink, insertPartner } from '../../support/campaigns.mts';

const TODAY = '2026-12-14';
let w: CampaignWorld;
let partner: PartnerRow;
let link: string;
beforeEach(async () => {
  w = await campaignWorld();
  partner = await insertPartner(w.db);
  link = await insertLink(w.db, partner);
});

const manual = () => w.campaigns.create(partner, { name: 'Manual', linkIds: [link], startsOn: '2026-12-10', endsOn: '2026-12-12', currency: 'USD', split: 'even', amountMinor: 0n }, ACTOR);

describe('leadsOf', () => {
  it('gives a manual campaign the claims through its links on its days only', async () => {
    const c = await manual();
    const inside = await insertClaim(w.db, partner, { linkId: link, day: '2026-12-11' });
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-09' });
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-11', state: 'rejected' });
    expect(await leadsOf(w.db, partner.id, [c.id], TODAY)).toEqual([{ campaignId: c.id, userId: inside, linkId: link, day: '2026-12-11' }]);
  });

  it('gives an imported campaign the claims that reach its ads by click id or by the ad link', async () => {
    const adLink = await insertLink(w.db, partner, 2);
    const c = await w.campaigns.createImported(
      partner,
      {
        name: 'Meta run',
        network: 'meta',
        externalId: 'c-1',
        startsOn: '2026-12-10',
        endsOn: null,
        ads: [
          { externalAdsetId: 's-1', externalAdId: 'ad-1' },
          { externalAdsetId: 's-1', externalAdId: 'ad-2', linkId: adLink },
        ],
      },
      ACTOR,
    );
    const byClick = await insertClaim(w.db, partner, { linkId: link, day: '2026-12-11', clickId: 'ad-1' });
    const byLink = await insertClaim(w.db, partner, { linkId: adLink, day: '2026-12-12', clickId: 'fbclid-x' });
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-12', clickId: 'other' });
    const leads = await leadsOf(w.db, partner.id, [c.id], TODAY);
    expect(leads.map((l) => l.userId).sort()).toEqual([byClick, byLink].sort());
  });

  it('counts no claim of another partner that carries the click id of an ad', async () => {
    const c = await w.campaigns.createImported(partner, { name: 'Meta run', network: 'meta', externalId: 'c-1', startsOn: '2026-12-10', endsOn: null, ads: [{ externalAdsetId: 's-1', externalAdId: 'ad-1' }] }, ACTOR);
    const other = await insertPartner(w.db);
    await insertClaim(w.db, other, { linkId: await insertLink(w.db, other), day: '2026-12-11', clickId: 'ad-1' });
    expect(await leadsOf(w.db, partner.id, [c.id], TODAY)).toEqual([]);
  });
});

describe('previewLeads', () => {
  it('counts the leads of the links on the days and before the start', async () => {
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-02' });
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-05' });
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-11' });
    expect(await previewLeads(w.db, partner.id, [link], '2026-12-10', TODAY)).toEqual({ inDays: 1, before: { leads: 2, firstDay: '2026-12-02', lastDay: '2026-12-05' } });
  });
});

describe('lastLeadOutside', () => {
  it('names the last day a link of the campaign had a lead outside its days', async () => {
    const c = await manual();
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-08' });
    await insertClaim(w.db, partner, { linkId: link, day: '2026-12-13' });
    expect(await lastLeadOutside(w.db, partner.id, [c.id], TODAY)).toEqual(new Map([[c.id, '2026-12-13']]));
  });
});
