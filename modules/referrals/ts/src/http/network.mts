// The network routes: the people at one depth, the figures per level, and one person. A person is
// named by the id of their claim, and only a person inside the network of the caller answers.
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, systemClock, z } from '@launchwrighthq/kernel';
import type { PersonAnswer, ReferralPerson, ReferralsPage, ReferralTree } from '../client/services/types.mts';
import type { Member } from '../services/network.mts';
import { REFERRAL_NETWORK, REFERRAL_RATES, REWARD_READER } from '../tokens.mts';
import { rewardPage } from './rewards.mts';
import { configOf, cursorField, offsetCursor, offsetOf, PAGE, parseInput, peopleOf, sessionUser } from './shared.mts';

const listInput = z.object({ depth: z.coerce.number().int().min(1).default(1), cursor: cursorField });
const personInput = z.object({ id: z.uuid(), cursor: cursorField });

/** The wire form of `members`, with their names and what `readerId` earned from each. */
async function peopleView(ctx: RequestContext, tenantId: string, readerId: string, members: ReadonlyArray<Omit<Member, 'inviterId'>>): Promise<ReferralPerson[]> {
  const ids = members.map((m) => m.userId);
  const [names, earned] = await Promise.all([peopleOf(ctx).names(tenantId, ids), ctx.get(REWARD_READER).bySource(tenantId, readerId, ids)]);
  return members.map((m) => ({
    id: m.claimId,
    depth: m.depth,
    pending: m.pending,
    name: names.get(m.userId) ?? null,
    joinedAt: m.claimedAt.toISOString(),
    earned: earned.get(m.userId) ?? {},
  }));
}

/** `GET /v1/referrals?depth=&cursor=`: one page of the people at `depth` (default 1), with what the caller earned from each. */
export async function listReferrals({ ctx, input }: HandlerArgs): Promise<ReferralsPage> {
  const { depth, cursor } = parseInput(listInput, input);
  const max = configOf(ctx).network.depth;
  if (depth > max) throw new HttpError(400, 'referrals.input.invalid', `Field "depth" is ${max} at most`);
  const { userId, tenantId } = sessionUser(ctx);
  const offset = await offsetOf(cursor);
  const network = ctx.get(REFERRAL_NETWORK);
  const [members, levels] = await Promise.all([network.downline(tenantId, userId, { limit: PAGE + 1, offset, depth }), network.levels(tenantId, userId)]);
  const page = members.slice(0, PAGE);
  return {
    depth,
    people: await peopleView(ctx, tenantId, userId, page),
    total: levels.find((l) => l.depth === depth)?.count ?? 0,
    cursor: members.length > PAGE ? offsetCursor(offset + PAGE) : null,
  };
}

/** `GET /v1/referrals/tree`: the people, pending people, rate in force and earnings of each level. */
export async function referralTree({ ctx }: HandlerArgs): Promise<ReferralTree> {
  const { userId, tenantId } = sessionUser(ctx);
  const now = (ctx.container.has(CLOCK) ? ctx.get(CLOCK) : systemClock).date();
  const [rates, levels, earned] = await Promise.all([
    ctx.get(REFERRAL_RATES).at(tenantId, now),
    ctx.get(REFERRAL_NETWORK).levels(tenantId, userId),
    ctx.get(REWARD_READER).byLevel(tenantId, userId),
  ]);
  return {
    levels: rates.map((rate, i) => {
      const depth = i + 1;
      const level = levels.find((l) => l.depth === depth);
      return { depth, rate, people: level?.count ?? 0, pending: level?.pending ?? 0, earned: earned.get(depth) ?? {} };
    }),
  };
}

/** `GET /v1/referrals/people/:id?cursor=`: one person and one page of the reward lines from them. 404 outside the network. */
export async function referralPerson({ ctx, input }: HandlerArgs): Promise<PersonAnswer> {
  const { id, cursor } = parseInput(personInput, input);
  const { userId, tenantId } = sessionUser(ctx);
  const found = await peopleOf(ctx).personOf(tenantId, userId, id);
  if (found === null) throw new HttpError(404, 'referrals.person.not_found', 'No such person in your network');
  const [[person], lines] = await Promise.all([peopleView(ctx, tenantId, userId, [found]), rewardPage(ctx, tenantId, userId, { cursor, sourceUserId: found.userId })]);
  return { person: person as ReferralPerson, history: lines.history, cursor: lines.cursor };
}
