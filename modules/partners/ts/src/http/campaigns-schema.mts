// The wire shapes of the campaign routes, the campaign widgets and the Campaigns group of the
// partner API. Money is USD minor units unless a field names its currency; a ratio is basis points.
import { z } from '@launchwrighthq/kernel';
import { CAMPAIGN_SPLITS } from '../schema.mts';
import type { CampaignFigures } from '../services/campaign-figures.mts';
import type { CampaignView } from '../services/campaign-figures-views.mts';
import { payments, settlements } from '../services/figure-marks.mts';
import { CAMPAIGN_LINKS_MAX, CAMPAIGN_NAME_MAX, CAMPAIGN_SPEND_DAYS_MAX } from '../services/campaigns-rules.mts';

const minor = z.number().int();
const orNull = minor.nullable();

export const figuresSchema = z.object({
  spendMinor: minor,
  leads: minor,
  paying: payments(minor),
  cplMinor: orNull,
  cacMinor: payments(orNull),
  returnMinor: settlements(minor),
  ltvMinor: settlements(orNull),
  profitMinor: settlements(minor),
  roiBp: settlements(orNull),
  roasBp: settlements(orNull),
  /** The operator only: the net revenue of the leads, per lead, and over the spend. */
  our: payments(z.object({ netMinor: payments(minor), netPerLeadMinor: payments(orNull), roasBp: payments(orNull) })),
});
export type FiguresView = z.infer<typeof figuresSchema>;

export const campaignSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(['running', 'ended', 'archived']),
  startsOn: z.string(),
  endsOn: z.string().nullable(),
  days: minor,
  /** `manual`, or `imported` for a campaign that the ad tooling of a product feeds. */
  source: z.enum(['manual', 'imported']),
  /** The ad network of an imported campaign, such as `meta`; null for a manual one. */
  network: z.string().nullable(),
  split: z.string(),
  currency: z.string(),
  /** Minor units of `currency` as decimal digits. */
  amountMinor: z.string(),
  /** The stored days of a daily campaign, each in minor units of its own currency as decimal digits; empty for an even one. */
  spendDays: z.array(z.object({ day: z.string(), currency: z.string(), amountMinor: z.string() })),
  budgetMinor: orNull,
  spendMinor: minor,
  links: z.array(z.object({ id: z.string(), code: minor, name: z.string() })),
  tags: z.array(z.object({ id: z.string(), name: z.string() })),
  lastLeadOutside: z.string().nullable(),
  createdAt: z.string(),
  figures: figuresSchema,
  range: figuresSchema,
  prior: figuresSchema.nullable(),
});
export type CampaignWire = z.infer<typeof campaignSchema>;

export const campaignListSchema = z.object({
  rows: z.array(campaignSchema),
  /** The listed campaigns summed: in the range and in the period before it, null for `all`. */
  totals: z.object({ range: figuresSchema, prior: figuresSchema.nullable() }),
});

const day = z.iso.date();
/** Minor units: a whole number, or decimal digits for an amount past 2^53 such as ETH in wei. */
const amount = z.union([z.number().int().min(0), z.string().regex(/^\d{1,40}$/)]);
const currency = z.string().regex(/^[A-Z]{3}$/);

export const draftFields = {
  name: z.string().max(CAMPAIGN_NAME_MAX * 2),
  linkIds: z.array(z.uuid()).min(1).max(CAMPAIGN_LINKS_MAX),
  startsOn: day,
  endsOn: day.nullable().default(null),
  currency: currency.default('USD'),
  split: z.enum(CAMPAIGN_SPLITS).default('even'),
  amountMinor: amount.optional().describe('The figure of an even campaign in minor units of `currency`.'),
  days: z
    .array(z.object({ day, amountMinor: amount }))
    .max(CAMPAIGN_SPEND_DAYS_MAX)
    .optional()
    .describe('The days of a daily campaign in minor units of `currency`.'),
  tags: z.array(z.string().max(64)).max(40).optional(),
};

export const spendEntrySchema = z.object({
  day,
  amountMinor: amount,
  /** Absent: the currency of the request. */
  currency: currency.optional(),
  impressions: z.number().int().min(0).nullable().optional(),
  clicks: z.number().int().min(0).nullable().optional(),
});

export const ratedDaySchema = z.object({
  day: z.string(),
  state: z.enum(['inside', 'before', 'after', 'future']),
  currency: z.string(),
  amountMinor: z.string(),
  usdMinor: orNull,
  rate: z.string().nullable(),
  rateQuoted: z.string().nullable(),
  rateDay: z.string().nullable(),
});

export const previewSchema = z.object({
  days: z.array(ratedDaySchema),
  /** The USD of the days that converted. */
  usdTotalMinor: minor,
  /** The days without a rate on them or before them: a save of them is refused. */
  noRate: z.array(z.string()),
  /** With links: the leads of those links on the days, and before the start. */
  leads: z.object({ inDays: minor, before: z.object({ leads: minor, firstDay: z.string(), lastDay: z.string() }).nullable() }).nullable(),
});

/** An amount of the wire as a bigint. */
export const minorOf = (v: number | string): bigint => BigInt(v);

/** Who reads a view: the operator alone gets the `our` figures. */
export interface CampaignReader {
  operator: boolean;
}

/** The figures as a reader sees them. */
export function figuresFor(f: CampaignFigures, reader: CampaignReader): FiguresView {
  const { our, ...rest } = f;
  return reader.operator ? { ...rest, our } : rest;
}

export function campaignFor(v: CampaignView, reader: CampaignReader): CampaignWire {
  return { ...v, figures: figuresFor(v.figures, reader), range: figuresFor(v.range, reader), prior: v.prior === null ? null : figuresFor(v.prior, reader) };
}
