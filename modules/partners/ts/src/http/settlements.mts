// The twin routes of the Settlements page: the page data at `/settlements`, the quote of a request
// and the request itself. An operator reads the page through the twin route and never requests a
// payout for a partner.
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { partnerRow, type PartnerScope, scopeActor } from '../partner/services/kind.mts';
import { partnerError } from '../services/errors.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { figureTwin, payments } from '../services/figure-marks.mts';
import { EARNING_GROUPS } from '../services/ledger-read.mts';
import { type PayoutLine, payoutLine, settlementsPage } from '../services/payouts-page.mts';
import { PARTNER_MONEY_CONFIG, PARTNER_PAYOUTS, PARTNER_RAILS, PARTNER_TERMS } from '../services/payouts-setup.mts';
import { PAYOUT_MODELS } from '../schema.mts';

const twin = figureTwin;
const DAY_MS = 86_400_000;
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

export const payoutLineSchema = z.object({
  id: z.string(),
  requestId: z.string().nullable(),
  amountMinor: z.number().int(),
  currency: z.string(),
  rail: z.string(),
  railLabel: z.string(),
  address: z.string(),
  state: z.enum(['pending', 'paid', 'rejected']),
  requestedAt: z.string(),
  decidedAt: z.string().nullable(),
  txHash: z.string().nullable(),
  explorerUrl: z.string().nullable(),
  note: z.string().nullable(),
  reason: z.string().nullable(),
});
export type PayoutLineView = z.infer<typeof payoutLineSchema>;

export const payoutLineView = (p: PayoutLine): PayoutLineView => ({
  ...p,
  state: p.state as PayoutLineView['state'],
  requestedAt: p.requestedAt.toISOString(),
  decidedAt: iso(p.decidedAt),
});

const earningsRowSchema = z.object({
  start: z.string(),
  payments: payments(z.number().int()),
  goals: z.number().int(),
  earnedMinor: z.number().int(),
  refundsMinor: z.number().int(),
  netMinor: z.number().int(),
  pendingMinor: z.number().int(),
  availableMinor: z.number().int(),
});

export const settlementsSchema = z.object({
  visible: z.boolean(),
  enabled: z.boolean(),
  terms: z.object({
    model: z.enum(PAYOUT_MODELS),
    shareBp: z.number().int(),
    cpaRule: z.string(),
    payoutDays: z.number().int(),
    cpaHoldDays: z.number().int(),
    minRequestMinor: z.number().int().nullable(),
    currency: z.string(),
    goalPrices: z.record(z.string(), z.number().int()),
  }),
  balance: z.object({ availableMinor: z.number().int(), pendingMinor: z.number().int(), nextUnlockAt: z.string().nullable(), minimumMinor: z.number().int() }),
  earned: z.object({ totalMinor: z.number().int(), inRangeMinor: z.number().int() }),
  /** Each count of payments is absent for a viewer without payments. The count of shares from a payment without its fee (`net`) and from its price (`price`). */
  shareBases: payments(z.object({ net: z.number().int(), price: z.number().int() })),
  /** The payments that wait for an exchange rate, and their currencies. */
  waiting: payments(z.object({ payments: z.number().int(), currencies: z.array(z.string()) })),
  withdrawn: z.object({ minor: z.number().int(), lastAt: z.string().nullable() }),
  /** The wallet that a manager set. */
  wallet: z.object({ rail: z.string(), label: z.string(), address: z.string() }).nullable(),
  canRequest: z.boolean(),
  usualWaitHours: z.number().int(),
  open: payoutLineSchema.nullable(),
  requests: z.array(payoutLineSchema),
  earnings: z.object({ group: z.enum(EARNING_GROUPS), rows: z.array(earningsRowSchema) }),
});
export type SettlementsView = z.infer<typeof settlementsSchema>;

/** An operator reads a partner page and never acts as the partner. */
function partnerOnly(scope: PartnerScope): void {
  if (scope.operatorView) throw partnerError(403, 'partners.twin.read_only', 'An operator cannot request a payout for a partner.');
}

export const getSettlements = twin({
  id: 'settlements.get',
  summary: 'The Settlements page: terms, balances, wallet, requests and earnings',
  input: z.object({ range: rangeField, group: z.enum(EARNING_GROUPS).default('day'), earnings: rangeField }),
  output: settlementsSchema,
  async handle({ ctx, scope, input }) {
    const now = ctx.get(CLOCK).date();
    const earned = rangeWindow(input.range, now);
    const page = await settlementsPage(
      ctx.get(DB),
      await partnerRow(ctx, scope),
      { earnedIn: earned.from === null ? null : { from: earned.from, to: earned.to ?? new Date(now.getTime() + DAY_MS) }, group: input.group, earningsFrom: rangeWindow(input.earnings, now).from, now },
      { terms: ctx.get(PARTNER_TERMS), payouts: ctx.get(PARTNER_PAYOUTS), rails: ctx.get(PARTNER_RAILS), usualWaitHours: ctx.get(PARTNER_MONEY_CONFIG).usualWaitHours },
    );
    return {
      ...page,
      balance: { ...page.balance, nextUnlockAt: iso(page.balance.nextUnlockAt) },
      withdrawn: { minor: page.withdrawn.minor, lastAt: iso(page.withdrawn.lastAt) },
      open: page.open === null ? null : payoutLineView(page.open),
      requests: page.requests.map(payoutLineView),
    };
  },
});

export const quoteSchema = z.object({ amountMinor: z.number().int(), currency: z.string(), rail: z.string(), railLabel: z.string(), address: z.string(), minimumMinor: z.number().int() });

export const quoteSettlement = twin({
  id: 'settlements.quote',
  summary: 'What a payout request would take now, or why it cannot be made',
  output: quoteSchema,
  async handle({ ctx, scope }) {
    const q = await ctx.get(PARTNER_PAYOUTS).quote(await partnerRow(ctx, scope));
    return { ...q, railLabel: ctx.get(PARTNER_RAILS).find(q.rail)?.label ?? q.rail };
  },
});

export const requestSettlement = twin({
  id: 'settlements.request',
  method: 'POST',
  summary: 'Request a payout of the whole available balance',
  input: z.object({ expectedMinor: z.number().int().optional() }),
  output: payoutLineSchema,
  async handle({ ctx, scope, input }) {
    partnerOnly(scope);
    const row = await ctx.get(PARTNER_PAYOUTS).request(await partnerRow(ctx, scope), scopeActor(scope), input.expectedMinor === undefined ? {} : { expectedMinor: input.expectedMinor });
    return payoutLineView(payoutLine(row, ctx.get(PARTNER_RAILS)));
  },
});
