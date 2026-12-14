// The campaigns seed of the playground tests, on top of the partner program seed. EUR rates go to
// the fake fx source for the last 7 UTC days but one (`RATE_GAP`), and the rate table takes them
// through `FX.backfill`. A manual campaign spends 700.00 EUR evenly over those 7 days on the first
// link, so the gap day converts at the rate of the day before. An imported campaign holds one Meta
// ad, two arrivals with the click id of that ad, and 3 network days in USD with their counts.
import { DB, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type Actor, type App, CLOCK } from '@launchwrighthq/kernel';
import { campaignSpendDays, PARTNER_CAMPAIGNS, type CampaignRow, type PartnerRow } from '@launchwrighthq/partners';
import { type FakeFxSource, FX, FX_SOURCES } from '@launchwrighthq/payments';
import { asc, eq } from 'drizzle-orm';
import { arrive, join, settle } from './partners-seed.mts';

const DAY_MS = 86_400_000;
/** The currency of the manual campaign. The fake fx source prices it on the seeded days only. */
export const SPEND_CURRENCY = 'EUR';
/** The EUR per USD of each seeded day, oldest first. The day at `RATE_GAP` has no rate. */
export const EUR_PER_USD = ['0.80', '0.85', '0.90', null, '1.00', '1.05', '1.10'] as const;
export const RATE_GAP = 3;
/** The manual campaign: 700.00 EUR, 100.00 EUR on each of its 7 days. */
export const MANUAL = { name: 'Spring push', amountMinor: 70_000n } as const;
/** The USD cents of each day of the manual campaign at its dated rate, half away from zero. */
export const MANUAL_USD_MINOR = [12_500, 11_765, 11_111, 11_111, 10_000, 9_524, 9_091] as const;
/** The imported campaign, its one ad set and the network days in USD cents with their counts. */
export const IMPORTED = { name: 'Meta autumn', network: 'meta', externalId: '120200000000001', adsetId: '120210000000001' } as const;
/** The ad of the imported campaign. One ad id belongs to one campaign of a network, so each partner gets its own. */
export const adIdOf = (partner: PartnerRow): string => `ad-${partner.id.slice(-12)}`;
export const NETWORK_DAYS = [
  { amountMinor: 4_000n, impressions: 12_000, clicks: 240 },
  { amountMinor: 5_000n, impressions: 15_000, clicks: 300 },
  { amountMinor: 6_000n, impressions: 18_000, clicks: 330 },
] as const;

/** The UTC day `n` days before today. */
export function daysAgo(app: App, n: number): string {
  return new Date(app.get(CLOCK).now() - n * DAY_MS).toISOString().slice(0, 10);
}

/** The 7 UTC days of the manual campaign, oldest first: today is the last. */
export function campaignDays(app: App): string[] {
  return EUR_PER_USD.map((_, i) => daysAgo(app, EUR_PER_USD.length - 1 - i));
}

/** Sets the EUR rates on the fake fx source and stores them through `FX.backfill`. Safe to run twice. */
export async function seedRates(app: App): Promise<void> {
  const days = campaignDays(app);
  const fake = app.get(FX_SOURCES).driver('fake') as FakeFxSource;
  EUR_PER_USD.forEach((value, i) => {
    if (value !== null) fake.set(SPEND_CURRENCY, value, days[i]);
  });
  await app.get(FX).backfill([SPEND_CURRENCY], days[0] as string, days.at(-1) as string);
}

export interface SeededCampaigns {
  manual: CampaignRow;
  imported: CampaignRow;
  /** The users who arrived through the ad of the imported campaign. */
  adUsers: string[];
}

/**
 * The two campaigns of `partner`. `linkId` is the link of the manual campaign; `adLink` carries
 * the arrivals of the ad, which no campaign holds, so the click id alone makes them leads.
 */
export async function seedCampaigns(app: App, partner: PartnerRow, owner: Actor, linkId: string, adLink: { token: string }): Promise<SeededCampaigns> {
  await seedRates(app);
  const days = campaignDays(app);
  const service = app.get(PARTNER_CAMPAIGNS);
  const manual = await service.create(
    partner,
    { name: MANUAL.name, linkIds: [linkId], startsOn: days[0] as string, endsOn: days.at(-1) as string, currency: SPEND_CURRENCY, split: 'even', amountMinor: MANUAL.amountMinor },
    owner,
  );
  const imported = await service.createImported(
    partner,
    { name: IMPORTED.name, network: IMPORTED.network, externalId: IMPORTED.externalId, startsOn: daysAgo(app, 2), endsOn: null, ads: [{ externalAdsetId: IMPORTED.adsetId, externalAdId: adIdOf(partner) }] },
    owner,
  );
  await service.putNetworkDays(
    partner,
    imported.id,
    NETWORK_DAYS.map((d, i) => ({ day: daysAgo(app, NETWORK_DAYS.length - 1 - i), currency: 'USD', amountMinor: d.amountMinor, impressions: d.impressions, clicks: d.clicks })),
  );
  const adUsers: string[] = [];
  for (const [i, name] of ['Ad reader 1', 'Ad reader 2'].entries()) {
    adUsers.push(await join(app, await arrive(app, `https://playground.test/?ref=${adLink.token}&c=${adIdOf(partner)}`), name));
    if (i === 0) await settle(app, adUsers[0] as string);
  }
  return { manual, imported, adUsers };
}

/** The stored spend days of a campaign, oldest first. */
export function spendDaysOf(app: App, campaignId: string) {
  return app.get(DB).select().from(campaignSpendDays).where(eq(campaignSpendDays.campaignId, campaignId)).orderBy(asc(campaignSpendDays.day));
}

/** The owner actor of a partner. */
export const ownerActor = (partner: PartnerRow): Actor => ({ userId: partner.ownerId, tenantId: DEFAULT_TENANT_ID, via: 'session' });
