// The reward routes: the totals by kind with one page of reward lines, and the claim of the totals
// with a retry key.
import { decodeCursor, encodeCursor } from '@launchwrighthq/db';
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { ClaimRewardsAnswer, RewardLine, RewardsAnswer } from '../client/services/types.mts';
import { CLAIM_KEY_MAX } from '../services/rewards-claim.mts';
import type { RewardRow } from '../services/rewards.mts';
import { REWARD_CLAIMS, REWARD_READER } from '../tokens.mts';
import { currencyOf, cursorField, PAGE, parseInput, peopleOf, sessionUser, withCursor } from './shared.mts';

const listInput = z.object({ cursor: cursorField });
const claimInput = z.strictObject({ key: z.string().trim().min(1).max(CLAIM_KEY_MAX) });

/** What refunds left of a reward and of its value. A cancelled reward shows its full amount. */
function worthOf(r: RewardRow): { amount: number; valueMinor: number } {
  if (r.cancelledAt !== null || r.reducedAmount === 0) return { amount: r.amount, valueMinor: r.valueMinor };
  const amount = r.amount - r.reducedAmount;
  return { amount, valueMinor: Number((BigInt(r.valueMinor) * BigInt(amount)) / BigInt(r.amount)) };
}

/** The row of a cursor of `encodeCursor([iso, id])`, or undefined for the first page. */
async function beforeOf(cursor: string | undefined): Promise<{ createdAt: Date; id: string } | undefined> {
  if (cursor === undefined) return undefined;
  const [at = '', id = ''] = await withCursor(async () => decodeCursor(cursor));
  const createdAt = new Date(at);
  if (Number.isNaN(createdAt.getTime()) || !z.uuid().safeParse(id).success) throw new HttpError(400, 'referrals.cursor.invalid', 'The cursor is not valid. Pass the cursor of the previous page.');
  return { createdAt, id };
}

/**
 * One page of the reward lines of `earnerId`, newest first: every line, or the lines from
 * `sourceUserId`. Each line names its source user by claim id and by display name.
 */
export async function rewardPage(
  ctx: RequestContext,
  tenantId: string,
  earnerId: string,
  opts: { cursor: string | undefined; sourceUserId?: string },
): Promise<{ history: RewardLine[]; cursor: string | null }> {
  const before = await beforeOf(opts.cursor);
  const page = { limit: PAGE + 1, ...(before === undefined ? {} : { before }) };
  const people = peopleOf(ctx);
  const rows: RewardRow[] = opts.sourceUserId === undefined ? await ctx.get(REWARD_READER).history(tenantId, earnerId, page) : await people.linesFrom(tenantId, earnerId, opts.sourceUserId, page);
  const shown = rows.slice(0, PAGE);
  const sources = [...new Set(shown.map((r) => r.sourceUserId))];
  const [claimIds, names] = await Promise.all([people.claimIds(tenantId, sources), people.names(tenantId, sources)]);
  const last = shown.at(-1);
  return {
    history: shown.map((r) => ({
      id: r.id,
      kind: r.kind,
      ...worthOf(r),
      currency: r.currency,
      baseAmount: r.baseAmount,
      depth: r.depth,
      sourceKind: r.sourceKind,
      personId: claimIds.get(r.sourceUserId) ?? null,
      name: names.get(r.sourceUserId) ?? null,
      createdAt: r.createdAt.toISOString(),
      cancelled: r.cancelledAt !== null,
      held: r.cancelledAt === null && r.heldAt !== null,
    })),
    cursor: rows.length > PAGE && last !== undefined ? encodeCursor([last.createdAt.toISOString(), last.id]) : null,
  };
}

/** `GET /v1/referrals/rewards?cursor=`: the totals of each kind, the money value of them all, and one page of the reward lines. */
export async function listRewards({ ctx, input }: HandlerArgs): Promise<RewardsAnswer> {
  const { cursor } = parseInput(listInput, input);
  const { userId, tenantId } = sessionUser(ctx);
  const reader = ctx.get(REWARD_READER);
  const [totals, valueMinor, page] = await Promise.all([reader.balances(tenantId, userId), reader.value(tenantId, userId), rewardPage(ctx, tenantId, userId, { cursor })]);
  return { totals, valueMinor, currency: currencyOf(ctx), history: page.history, cursor: page.cursor };
}

/**
 * `POST /v1/referrals/rewards/claim` `{ key }`: pays the whole units to claim of each kind through
 * its payout writer. A key used before answers the first claim with `created` false and pays nothing.
 */
export async function claimRewards({ ctx, input }: HandlerArgs): Promise<ClaimRewardsAnswer> {
  const { key } = parseInput(claimInput, input);
  const { userId, tenantId } = sessionUser(ctx);
  const done = await ctx.get(REWARD_CLAIMS).claim(tenantId, userId, key);
  return { created: !done.replay && done.claim !== null, paid: done.amounts, totals: await ctx.get(REWARD_READER).balances(tenantId, userId) };
}
