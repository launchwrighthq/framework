// The framework goal conditions. The content conditions sum the progress readers of the content
// targets of the product; the account conditions read `auth`; the payment conditions read the
// payment facts of the partner.
import { devices, identities, users } from '@launchwrighthq/auth/schema';
import { z } from '@launchwrighthq/kernel';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { facts } from '../schema.mts';
import type { ConditionContext, GoalCondition } from './registries.mts';

const none = z.object({}).strict();

/** The sum of one progress reader over the content targets that have it. */
async function progress(ctx: ConditionContext, read: 'consumed' | 'completed', percent: number): Promise<number> {
  let total = 0;
  for (const target of ctx.targets.list()) {
    const c = { db: ctx.db, tenantId: ctx.tenantId, userId: ctx.userId };
    if (read === 'consumed' && target.consumed !== undefined) total += await target.consumed(c, percent);
    if (read === 'completed' && target.completed !== undefined) total += await target.completed(c);
  }
  return total;
}

async function exists(query: Promise<unknown[]>): Promise<boolean> {
  return (await query).length > 0;
}

const contentConsumed: GoalCondition = {
  name: 'content_consumed',
  label: 'Consumed content',
  params: z.object({ count: z.number().int().min(1).max(1000), percent: z.number().int().min(1).max(100) }).strict(),
  met: async (ctx, p) => (await progress(ctx, 'consumed', p.percent as number)) >= (p.count as number),
};

const contentCompleted: GoalCondition = {
  name: 'content_completed',
  label: 'Completed content',
  params: z.object({ count: z.number().int().min(1).max(1000).default(1) }).strict(),
  met: async (ctx, p) => (await progress(ctx, 'completed', 100)) >= (p.count as number),
};

const pwaInstalled: GoalCondition = {
  name: 'pwa_installed',
  label: 'Installed the app',
  params: none,
  met: (ctx) =>
    exists(
      ctx.db
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.tenantId, ctx.tenantId), eq(devices.userId, ctx.userId), eq(devices.surface, 'pwa')))
        .limit(1),
    ),
};

const emailAdded: GoalCondition = {
  name: 'email_added',
  label: 'Added an email',
  params: none,
  met: (ctx) =>
    exists(
      ctx.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, ctx.userId), isNotNull(users.email)))
        .limit(1),
    ),
};

const telegramLinked: GoalCondition = {
  name: 'telegram_linked',
  label: 'Connected Telegram',
  params: none,
  met: (ctx) =>
    exists(
      ctx.db
        .select({ id: identities.id })
        .from(identities)
        .where(and(eq(identities.tenantId, ctx.tenantId), eq(identities.userId, ctx.userId), eq(identities.provider, 'telegram')))
        .limit(1),
    ),
};

const paid: GoalCondition = {
  name: 'paid',
  label: 'Paid',
  params: none,
  payments: true,
  met: (ctx) =>
    exists(
      ctx.db
        .select({ id: facts.id })
        .from(facts)
        .where(and(eq(facts.partnerId, ctx.partnerId), eq(facts.userId, ctx.userId), eq(facts.kind, 'user.paid_first')))
        .limit(1),
    ),
};

/** The payments of a user in one currency, summed in minor units, reach `minor`. */
const paidAmount: GoalCondition = {
  name: 'paid_amount',
  label: 'Paid an amount',
  params: z.object({ minor: z.number().int().min(1), currency: z.string().regex(/^[A-Z]{3}$/) }).strict(),
  payments: true,
  async met(ctx, p) {
    const [row] = await ctx.db
      .select({ sum: sql<string | null>`sum((${facts.payload}->>'amountMinor')::bigint)` })
      .from(facts)
      .where(and(eq(facts.partnerId, ctx.partnerId), eq(facts.userId, ctx.userId), eq(facts.kind, 'user.paid'), sql`${facts.payload}->>'currency' = ${p.currency as string}`));
    return Number(row?.sum ?? 0) >= (p.minor as number);
  },
};

export const FRAMEWORK_GOAL_CONDITIONS: readonly GoalCondition[] = [contentConsumed, contentCompleted, pwaInstalled, emailAdded, telegramLinked, paid, paidAmount];
