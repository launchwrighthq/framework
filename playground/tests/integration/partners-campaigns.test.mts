// Partner campaigns on the booted playground with the fake fx source: the campaigns seed, the
// operator twin routes of the campaign list, and a spend import that previews before its Save.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { campaignDays, EUR_PER_USD, IMPORTED, MANUAL_USD_MINOR, NETWORK_DAYS, RATE_GAP, type SeededCampaigns, seedCampaigns, spendDaysOf, SPEND_CURRENCY } from '../support/campaigns-seed.mts';
import { type SeededPartner, seedPartnerProgram } from '../support/partners-seed.mts';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

const CSRF = 'c'.repeat(32);

let booted: Booted;
let program: SeededPartner;
let seeded: SeededCampaigns;
let headers: Record<string, string>;
beforeAll(async () => {
  booted = await bootPlayground();
  program = await seedPartnerProgram(booted.app, { slug: 'campaigns-p1' });
  const owner = { userId: program.ownerId, tenantId: program.partner.tenantId, via: 'session' as const };
  seeded = await seedCampaigns(booted.app, program.partner, owner, (program.links[0] as { id: string }).id, program.links[2] as { token: string });
  const operator = await signedIn(booted.app, ['console.enter', 'partners.read', 'partners.write', 'campaigns.read']);
  headers = { cookie: `${operator.cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF, 'content-type': 'application/json' };
});
afterAll(async () => booted?.app.shutdown());

const twin = (path: string, init: RequestInit = {}): Promise<Response> => request(booted.hono, `/v1/console/partners/${program.partner.slug}${path}`, { headers, ...init });

interface Row {
  id: string;
  name: string;
  spendMinor: number;
  figures: { leads: number; paying: number; our?: { netMinor: number } };
}

describe('partner campaigns of the playground', () => {
  it('converts each spend day at its dated rate and the gap day at the day before', async () => {
    const days = campaignDays(booted.app);
    const stored = await spendDaysOf(booted.app, seeded.manual.id);
    expect(stored.map((d) => [d.day, d.currency, d.amountMinor, d.usdMinor, d.rate, d.rateDay])).toEqual(
      days.map((day, i) => {
        // The gap day has no rate of its own, so it takes the rate and the day of the day before.
        const at = i === RATE_GAP ? i - 1 : i;
        return [day, SPEND_CURRENCY, '10000', MANUAL_USD_MINOR[i], EUR_PER_USD[at], days[at]];
      }),
    );
  });

  it('counts the claims through the campaign link and through the ad click id as leads', async () => {
    const res = await twin('/campaigns?range=all');
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = ((await res.json()) as { rows: Row[] }).rows;
    const byName = new Map(rows.map((r) => [r.name, r]));
    const manual = byName.get(seeded.manual.name);
    const imported = byName.get(IMPORTED.name);
    // The first link of the program seed has 4 sign-ups, 3 of them paid; the ad has 2, 1 paid.
    expect([manual?.figures.leads, manual?.figures.paying, manual?.spendMinor]).toEqual([4, 3, MANUAL_USD_MINOR.reduce((n, v) => n + v, 0)]);
    expect([imported?.figures.leads, imported?.figures.paying, imported?.spendMinor]).toEqual([2, 1, NETWORK_DAYS.reduce((n, d) => n + Number(d.amountMinor), 0)]);
    expect(typeof manual?.figures.our?.netMinor).toBe('number');
  });

  it('previews imported spend days without a write and stores them on Save', async () => {
    const all = campaignDays(booted.app);
    // A campaign of its own on the second link, so the seeded campaign keeps its days.
    const draft = { name: 'Import target', linkIds: [(program.links[1] as { id: string }).id], startsOn: all[0], endsOn: all.at(-1), currency: SPEND_CURRENCY, split: 'even', amountMinor: 7_000 };
    const made = await twin('/campaigns', { method: 'POST', body: JSON.stringify(draft) });
    expect(made.status, await made.clone().text()).toBe(200);
    const id = ((await made.json()) as { id: string }).id;
    const days = all.slice(0, 2);
    const entries = days.map((day) => ({ day, amountMinor: 5_000 }));
    const before = await spendDaysOf(booted.app, id);
    const preview = await twin('/campaigns/preview', { method: 'POST', body: JSON.stringify({ campaign: id, currency: SPEND_CURRENCY, days: entries }) });
    expect(preview.status, await preview.clone().text()).toBe(200);
    const shown = (await preview.json()) as { days: Array<{ state: string; usdMinor: number }>; noRate: string[] };
    expect([shown.days.map((d) => d.state), shown.noRate]).toEqual([['inside', 'inside'], []]);
    expect(await spendDaysOf(booted.app, id)).toEqual(before);

    const saved = await twin(`/campaigns/${id}/spend`, { method: 'PUT', body: JSON.stringify({ currency: SPEND_CURRENCY, days: entries }) });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const after = await spendDaysOf(booted.app, id);
    expect(after.map((d) => [d.day, d.amountMinor, d.usdMinor])).toEqual(days.map((day, i) => [day, '5000', shown.days[i]?.usdMinor]));
  });
});
