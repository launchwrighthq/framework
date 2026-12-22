// The one rule for the money figures of a partner. A schema marks a figure with `payments(...)` or
// `settlements(...)`, or a row about a payment with a row mark. The twin routes and the partner API
// leave out each marked value that the viewer may not see, so no handler decides it on its own.
import { markedField, markedRow, twinEndpoints } from '@launchwrighthq/console';
import type { RequestContext } from '@launchwrighthq/http';
import type { z } from '@launchwrighthq/kernel';
import { and, like, notInArray, type SQL } from 'drizzle-orm';
import type { PartnerOrg, PartnerScope } from '../partner/services/kind.mts';
import { facts } from '../schema.mts';
import { goalKind, goalNumberOf } from './facts-kinds.mts';
import { PAYMENT_KINDS } from './pixels.mts';
import type { FunnelStepCount } from './funnels.mts';
import { FACT_KINDS, FUNNELS, PARTNER_GOALS } from './registries-tokens.mts';

const PAYMENTS = 'payments';
const SETTLEMENTS = 'settlements';

/** A figure of what the users paid: an amount, a count of payments or of payers, or a cost per payer. */
export const payments = <T extends z.ZodType>(schema: T) => markedField(PAYMENTS, schema);

/** A figure of what the partner earns: the earnings, and each ratio of them such as LTV, profit, ROI and ROAS. */
export const settlements = <T extends z.ZodType>(schema: T) => markedField(SETTLEMENTS, schema);

/** True for a fact kind about a payment: a checkout, a payment or a refund. */
export const isPaymentKind = (kind: string): boolean => PAYMENT_KINDS.includes(kind);

/** Rows that hold their fact kind in `field`: the row of a payment kind is a payments figure. */
export const paymentRows = <K extends string, T extends z.ZodType>(schema: T, field: K): T => markedRow(PAYMENTS, schema, (row) => isPaymentKind((row as Record<K, string>)[field]));

/** A list of fact kinds: a payment kind is a payments figure. */
export const paymentNames = <T extends z.ZodType<string, string>>(schema: T): T => markedRow(PAYMENTS, schema, (kind) => isPaymentKind(kind as string));

type FigureScope = Pick<PartnerScope, 'operatorView' | 'permissions'> & { org: Pick<PartnerOrg, 'features'> };

/** A member needs `payments.read`, and the payments switch of the partner on. An operator sees every figure. */
export const seesPayments = (scope: FigureScope): boolean => scope.operatorView || (scope.permissions.has('payments.read') && scope.org.features.includes('payments'));

/** Whether a scope sees the figures of a mark. A mark that this file does not know stays hidden. */
export function seesFigure(scope: FigureScope, mark: string): boolean {
  if (mark === PAYMENTS) return seesPayments(scope);
  return mark === SETTLEMENTS && (scope.operatorView || scope.permissions.has('settlements.read'));
}

/** `twinEndpoint` of a partner route whose answer can hold a marked figure. */
export const figureTwin = twinEndpoints<PartnerOrg>({ sees: seesFigure });

/**
 * The fact kinds that the viewer may not see: the payment kinds, and each goal on payments, because
 * who met it tells who paid. A goal with a price says what the partner earns, so `settlements.read`
 * shows it too. Empty for a viewer who sees payments.
 */
export async function hiddenKinds(ctx: RequestContext, scope: PartnerScope): Promise<ReadonlySet<string>> {
  if (seesPayments(scope)) return new Set();
  const goals = await ctx.get(PARTNER_GOALS).paymentKinds(scope.org.id);
  return new Set([...PAYMENT_KINDS, ...goals.unpriced, ...(seesFigure(scope, SETTLEMENTS) ? [] : goals.priced)]);
}

/** The condition on `facts.kind` of a goal that the viewer may see. */
export const goalFacts = (hidden: ReadonlySet<string>): SQL => and(like(facts.kind, 'goal.%'), hidden.size === 0 ? undefined : notInArray(facts.kind, [...hidden])) as SQL;

/**
 * The kinds that a fact list reads for the viewer. Undefined: every kind. An empty list: the filter
 * asked for payment kinds only, so no row fits. The query needs this, as its total counts the rows.
 */
export async function visibleKinds(ctx: RequestContext, scope: PartnerScope, asked: readonly string[]): Promise<string[] | undefined> {
  if (seesPayments(scope)) return asked.length === 0 ? undefined : [...asked];
  const hidden = await hiddenKinds(ctx, scope);
  if (asked.length > 0) return asked.filter((k) => !hidden.has(k));
  const goals = await ctx.get(PARTNER_GOALS).list(scope.org.id, { removed: true });
  const kinds = ctx.get(FACT_KINDS).list().map((k) => k.name);
  return [...kinds.filter((k) => goalNumberOf(k) === null), ...goals.map((g) => goalKind(g.number))].filter((k) => !hidden.has(k));
}

/** The steps of a funnel for the viewer. A step that counts a hidden kind leaves. The key of a goal step is its fact kind. */
export function visibleSteps<S extends Pick<FunnelStepCount, 'key'>>(ctx: RequestContext, hidden: ReadonlySet<string>, funnel: string, steps: readonly S[]): S[] {
  const paid = new Set(ctx.get(FUNNELS).get(funnel).steps.filter((s) => s.kinds.some((k) => hidden.has(k))).map((s) => s.key));
  return steps.filter((s) => !paid.has(s.key) && !hidden.has(s.key));
}
