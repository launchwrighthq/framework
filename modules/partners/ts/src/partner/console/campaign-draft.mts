// The form state of the campaign dialog and the bodies it sends: the write of `POST` and `PATCH
// /campaigns` and the spend preview. Sums stay as typed text until they turn into minor units in
// decimal digits, so a coin with 18 decimals never passes through a float.
import type { CampaignWire } from '../../http/campaigns-schema.mts';
import { daysFrom, minorDecimal, typedMinor } from './campaign-money.mts';
import type { SpendImportResult } from './spend-import/index.mts';

export const CAMPAIGN_NAME_MAX = 60;

export interface CampaignDraft {
  name: string;
  linkIds: string[];
  startsOn: string;
  endsOn: string;
  /** A live campaign has no end and runs to today. */
  live: boolean;
  split: 'even' | 'daily';
  currency: string;
  /** The budget of an even campaign with an end, the spend so far without one, as typed. */
  amount: string;
  /** The typed spend of each day of a daily campaign. A blank day sends nothing. */
  dayAmounts: Record<string, string>;
}

export function draftOf(c: CampaignWire | null, today: string): CampaignDraft {
  if (c === null) return { name: '', linkIds: [], startsOn: today, endsOn: '', live: true, split: 'even', currency: 'USD', amount: '', dayAmounts: {} };
  return {
    name: c.name,
    linkIds: c.links.map((l) => l.id),
    startsOn: c.startsOn,
    endsOn: c.endsOn ?? '',
    live: c.endsOn === null,
    split: c.split === 'daily' ? 'daily' : 'even',
    currency: c.currency,
    amount: c.split === 'daily' ? '' : minorDecimal(c.amountMinor, c.currency),
    dayAmounts: c.split === 'daily' ? storedDays(c) : {},
  };
}

/**
 * The stored days of a daily campaign as typed sums, so an edit sends them back unchanged. The
 * dialog types one currency: when an import stored days in several, it shows none, and a save with
 * no typed day keeps the stored days.
 */
function storedDays(c: CampaignWire): Record<string, string> {
  if (c.spendDays.some((s) => s.currency !== c.currency)) return {};
  return Object.fromEntries(c.spendDays.map((s) => [s.day, minorDecimal(s.amountMinor, c.currency)]));
}

const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** The days of the draft through its end, or through today while it runs. Empty while a day is open. */
export function draftDays(d: CampaignDraft, today: string): string[] {
  if (!isDay(d.startsOn) || (!d.live && !isDay(d.endsOn))) return [];
  const last = d.live ? (today > d.startsOn ? today : d.startsOn) : d.endsOn;
  return daysFrom(d.startsOn, last);
}

/** The end of the draft as the server takes it: null while live. */
export const endOf = (d: CampaignDraft): string | null => (d.live ? null : d.endsOn);

/** The typed days of a daily draft that hold a sum, oldest first; null while one does not read. */
export function typedDays(d: CampaignDraft, today: string): Array<{ day: string; amountMinor: string }> | null {
  const out: Array<{ day: string; amountMinor: string }> = [];
  for (const day of draftDays(d, today)) {
    const text = (d.dayAmounts[day] ?? '').trim();
    if (text === '') continue;
    const minor = typedMinor(text, d.currency);
    if (minor === null) return null;
    out.push({ day, amountMinor: minor });
  }
  return out;
}

/** The spend part of a body: the figure of an even draft, or its typed days. Absent days keep the stored ones. */
function spendOf(d: CampaignDraft, today: string): { amountMinor: string } | { days: Array<{ day: string; amountMinor: string }> } | Record<string, never> | null {
  if (d.split === 'even') {
    const minor = typedMinor(d.amount.trim() === '' ? '0' : d.amount, d.currency);
    return minor === null ? null : { amountMinor: minor };
  }
  const days = typedDays(d, today);
  if (days === null) return null;
  return days.length === 0 ? {} : { days };
}

/** True when the end is before the start. */
export const endBeforeStart = (d: CampaignDraft): boolean => !d.live && isDay(d.endsOn) && d.endsOn < d.startsOn;

/** The body of a create or an edit, or null while the draft is not complete. */
export function writeBody(d: CampaignDraft, today: string) {
  const spend = spendOf(d, today);
  const name = d.name.trim();
  if (name === '' || name.length > CAMPAIGN_NAME_MAX || d.linkIds.length === 0 || spend === null || draftDays(d, today).length === 0 || endBeforeStart(d)) return null;
  return { name, linkIds: d.linkIds, startsOn: d.startsOn, endsOn: endOf(d), currency: d.currency, split: d.split, ...spend };
}

/** The body of the spend preview of the draft: its days, its links and its spend, never stored. */
export function previewBody(d: CampaignDraft, today: string) {
  const spend = spendOf(d, today);
  if (spend === null || draftDays(d, today).length === 0 || endBeforeStart(d)) return null;
  return { startsOn: d.startsOn, endsOn: endOf(d), currency: d.currency, split: d.split, ...(d.linkIds.length > 0 ? { linkIds: d.linkIds } : {}), ...spend };
}

/** The draft after an import into a campaign that is not created yet: its days or its total, and days that hold them. */
export function withImport(d: CampaignDraft, result: SpendImportResult): CampaignDraft {
  if (result.kind === 'even') return { ...d, split: 'even', currency: result.currency, amount: minorDecimal(String(result.amountMinor), result.currency) };
  const days = result.days;
  const first = days[0]?.day ?? d.startsOn;
  const last = days.at(-1)?.day ?? d.endsOn;
  const currency = days[0]?.currency ?? d.currency;
  return {
    ...d,
    split: 'daily',
    currency,
    startsOn: first < d.startsOn ? first : d.startsOn,
    endsOn: !d.live && last > d.endsOn ? last : d.endsOn,
    dayAmounts: Object.fromEntries(days.map((x) => [x.day, minorDecimal(String(x.amountMinor), currency)])),
  };
}
