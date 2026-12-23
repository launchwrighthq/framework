// The form state of the Payouts card and its reading: each field as the operator typed it, and
// either the body of `PUT /terms` or the errors of the fields that cannot be read. A text that is
// no number is an error and never 0.
import type { TermsCardView } from '../../http/terms.mts';
import { decimal, minorOf } from '../../partner/console/figures.tsx';

export type Terms = TermsCardView['terms'];

/** The cap of a text field: null for a blank one. A text that is no whole number in the range is an error and never a blank. */
export function readCap(text: string, range: { min: number; max?: number }): { value: number | null; error?: string } {
  if (text.trim() === '') return { value: null };
  const n = /^\d{1,9}$/.test(text.trim()) ? Number(text) : null;
  if (n !== null && n >= range.min && n <= (range.max ?? Number.MAX_SAFE_INTEGER)) return { value: n };
  return { value: null, error: range.max === undefined ? `Write a whole number from ${range.min}.` : `Write a whole number from ${range.min} to ${range.max}.` };
}

/** The shortest payout period, as the server checks it. */
export const PAYOUT_DAYS_MIN = 7;
/** The longest payout period or hold, as the server checks it. */
export const WAIT_DAYS_MAX = 365;

/** The sums and the days as the operator types them. */
export interface TermsDraft {
  model: string;
  share: string;
  payoutDays: string;
  cpaHoldDays: string;
  cpaRule: string;
  minimum: string;
  /** The price of each goal by its number. Blank: no price. */
  prices: Record<string, string>;
  reason: string;
}

/** The errors of the visible fields. The key of a goal price is the goal number. */
export interface TermsErrors {
  share?: string;
  payoutDays?: string;
  cpaHoldDays?: string;
  minimum?: string;
  prices: Record<string, string>;
}

export interface TermsReading {
  errors: TermsErrors;
  /** The first error with the name of its field, or null when every field reads. */
  fault: string | null;
  body: Record<string, unknown>;
}

export const draftOf = (t: Terms): TermsDraft => ({
  model: t.model,
  share: String(t.shareBp / 100),
  payoutDays: String(t.payoutDays),
  cpaHoldDays: String(t.cpaHoldDays),
  cpaRule: t.cpaRule,
  minimum: t.minRequestMinor === null ? '' : decimal(t.minRequestMinor, t.currency),
  prices: Object.fromEntries(Object.entries(t.goalPrices).map(([n, minor]) => [n, decimal(minor, t.currency)])),
  reason: '',
});

/** The share in basis points, or null for a text that is no percent from 0 to 100. */
function shareBpOf(text: string): number | null {
  if (!/^\d+([.,]\d{1,2})?$/.test(text.trim())) return null;
  const bp = Math.round(Number(text.trim().replace(',', '.')) * 100);
  return bp <= 10_000 ? bp : null;
}

function daysOf(text: string, min: number): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null;
  const days = Number(text);
  return days >= min && days <= WAIT_DAYS_MAX ? days : null;
}

const daysError = (min: number): string => `Write a whole number of days from ${min} to ${WAIT_DAYS_MAX}.`;

/** Six units of the currency as a person writes them, `6.00`. */
const example = (currency: string): string => decimal(minorOf('6', currency) ?? 0, currency);

/** A typed goal price stands for a price unless it is blank or 0. */
export const isPrice = (text: string | undefined, currency: string): boolean => (text ?? '').trim() !== '' && minorOf(text ?? '', currency) !== 0;

function faultOf(e: TermsErrors, currency: string): string | null {
  const [goal] = Object.keys(e.prices);
  if (goal !== undefined) return `Goal ${goal}: write the price as ${example(currency)}.`;
  const named: Array<[string, string | undefined]> = [
    ['Revenue share', e.share],
    ['Payout period', e.payoutDays],
    ['CPA hold', e.cpaHoldDays],
    ['Minimum to request', e.minimum],
  ];
  const found = named.find(([, error]) => error !== undefined);
  return found === undefined ? null : `${found[0]}: ${(found[1] as string).charAt(0).toLowerCase()}${(found[1] as string).slice(1)}`;
}

/** Reads the fields of the model in the draft. `goals` are the numbers of the live goals: the terms keep no other price. */
export function readTerms(d: TermsDraft, currency: string, goals: readonly number[]): TermsReading {
  const errors: TermsErrors = { prices: {} };
  const body: Record<string, unknown> = { model: d.model };
  if (d.model === 'share') {
    const shareBp = shareBpOf(d.share);
    const payoutDays = daysOf(d.payoutDays, PAYOUT_DAYS_MIN);
    if (shareBp === null) errors.share = 'Write a share from 0 to 100, such as 25.';
    if (payoutDays === null) errors.payoutDays = daysError(PAYOUT_DAYS_MIN);
    Object.assign(body, { shareBp, payoutDays });
  }
  if (d.model === 'cpa') {
    const cpaHoldDays = daysOf(d.cpaHoldDays, 0);
    if (cpaHoldDays === null) errors.cpaHoldDays = daysError(0);
    const goalPrices: Record<string, number> = {};
    for (const n of goals.map(String)) {
      if (!isPrice(d.prices[n], currency)) continue;
      const minor = minorOf(d.prices[n] ?? '', currency);
      if (minor === null) errors.prices[n] = `Write the price as ${example(currency)}.`;
      else goalPrices[n] = minor;
    }
    Object.assign(body, { cpaHoldDays, cpaRule: d.cpaRule, goalPrices });
  }
  if (d.model !== 'off') {
    const blank = d.minimum.trim() === '';
    const minimum = blank ? null : minorOf(d.minimum, currency);
    if (!blank && minimum === null) errors.minimum = `Write the sum as ${example(currency)}.`;
    body.minRequestMinor = minimum;
  }
  if (d.reason.trim() !== '') body.reason = d.reason.trim();
  return { errors, fault: faultOf(errors, currency), body };
}
