// The account fold hook of `payments`: money moves first when two users become one.
// It uses the contract of `db`, because `payments` cannot depend on `auth`.
import type { AccountFoldHook, Db } from '@launchwrighthq/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { entitlements, orders, payments } from '../schema.mts';

/** The subscription states that count as live. An order with no state yet counts as `active`. */
export const LIVE_SUBSCRIPTION_STATES = ['active', 'trialing', 'past_due'] as const;
/** The payment states of a settled payment that still holds money. */
export const SETTLED_PAYMENT_STATES = ['succeeded', 'partially_refunded'] as const;
/** The reason of a refused merge: both users hold a live subscription of one product. */
export const BOTH_SUBSCRIBED = 'payments.both_subscribed';

/** The product of an order: its `planRef`, else its title. */
const product = sql<string>`coalesce(${orders.planRef}, ${orders.title})`;

async function liveProducts(db: Db, tenantId: string, userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ product })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.subjectType, 'user'),
        eq(orders.subjectId, userId),
        eq(orders.mode, 'subscription'),
        eq(orders.state, 'paid'),
        inArray(sql`coalesce(${orders.subscriptionState}, 'active')`, [...LIVE_SUBSCRIPTION_STATES]),
      ),
    );
  return new Set(rows.map((r) => r.product));
}

/**
 * The hook (`order` 10, before every other module):
 * - `refuse` gives `payments.both_subscribed` when both users hold a paid subscription order of one
 *   product (`planRef`, else the title) in a live state.
 * - `rank` gives `settledWeight` to a user with a settled payment (`succeeded` or
 *   `partially_refunded`), else null.
 * - `fold` moves the orders (and with them their payments) and the entitlements of `from` to
 *   `into`. Entitlements stack: both sets stay. A second run finds no row of `from`.
 */
export function paymentsFoldHook(opts: { settledWeight: number }): AccountFoldHook<Db> {
  return {
    module: 'payments',
    order: 10,
    async refuse(q) {
      const [from, into] = await Promise.all([liveProducts(q.db, q.tenantId, q.from), liveProducts(q.db, q.tenantId, q.into)]);
      return [...from].some((p) => into.has(p)) ? BOTH_SUBSCRIBED : null;
    },
    async rank(q) {
      if (opts.settledWeight === 0) return null;
      const [settled] = await q.db
        .select({ id: payments.id })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .where(
          and(
            eq(orders.tenantId, q.tenantId),
            eq(orders.subjectType, 'user'),
            eq(orders.subjectId, q.userId),
            inArray(payments.state, [...SETTLED_PAYMENT_STATES]),
          ),
        )
        .limit(1);
      return settled === undefined ? null : opts.settledWeight;
    },
    async fold(ctx) {
      if (ctx.from === ctx.into) return;
      await ctx.tx
        .update(orders)
        .set({ subjectId: ctx.into })
        .where(and(eq(orders.tenantId, ctx.tenantId), eq(orders.subjectType, 'user'), eq(orders.subjectId, ctx.from)));
      await ctx.tx
        .update(entitlements)
        .set({ subjectId: ctx.into })
        .where(and(eq(entitlements.tenantId, ctx.tenantId), eq(entitlements.subjectType, 'user'), eq(entitlements.subjectId, ctx.from)));
    },
  };
}
