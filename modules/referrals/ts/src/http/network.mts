// The network routes: the people at one depth or at every level, the figures per level, the whole
// network in columns, the rates, and one person. A person is named by the id of their claim, and
// only a person inside the network of the caller answers.
import { requestTenant } from '@launchwrighthq/auth';
import { type HandlerArgs, HttpError, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, systemClock, z } from '@launchwrighthq/kernel';
import type { PersonAnswer, ReferralPerson, ReferralRates, ReferralsPage, ReferralTree, TreePeople } from '../client/services/types.mts';
import type { FoundPerson } from '../services/people-view.mts';
import { PERSON_PHOTOS, REFERRAL_NETWORK, REFERRAL_RATES, REWARD_READER } from '../tokens.mts';
import { rewardPage } from './rewards.mts';
import { configOf, currencyOf, cursorField, offsetCursor, offsetOf, PAGE, parseInput, peopleOf, sessionUser } from './shared.mts';

const listInput = z.object({ depth: z.union([z.literal('all'), z.coerce.number().int().min(1)]).default(1), cursor: cursorField });
const treeInput = z.object({ people: z.literal('1').optional() });

/** The people that one tree answer carries at most. */
const TREE_PEOPLE_MAX = 50_000;

const personInput = z.object({ id: z.uuid(), cursor: cursorField });

/** The wire form of `members`, with their names, their photos and what `readerId` earned from each. */
async function peopleView(ctx: RequestContext, tenantId: string, readerId: string, members: readonly FoundPerson[]): Promise<ReferralPerson[]> {
  const ids = members.map((m) => m.userId);
  const reader = ctx.get(REWARD_READER);
  const [names, photos, earned, values] = await Promise.all([
    peopleOf(ctx).names(tenantId, ids),
    ctx.container.has(PERSON_PHOTOS) && ids.length > 0 ? ctx.get(PERSON_PHOTOS).urls(tenantId, ids) : new Map<string, string>(),
    reader.bySource(tenantId, readerId, ids),
    reader.valueBySource(tenantId, readerId, ids),
  ]);
  return members.map((m) => ({
    id: m.claimId,
    parentId: m.parentId,
    depth: m.depth,
    pending: m.pending,
    name: names.get(m.userId) ?? null,
    photoUrl: photos.get(m.userId) ?? null,
    joinedAt: m.claimedAt.toISOString(),
    earned: earned.get(m.userId) ?? {},
    valueMinor: values.get(m.userId) ?? 0,
  }));
}

/** `GET /v1/referrals?depth=&cursor=`: one page of the people at `depth` (default 1, or `all`), with what the caller earned from each. */
export async function listReferrals({ ctx, input }: HandlerArgs): Promise<ReferralsPage> {
  const { depth, cursor } = parseInput(listInput, input);
  const max = configOf(ctx).network.depth;
  if (depth !== 'all' && depth > max) throw new HttpError(400, 'referrals.input.invalid', `Field "depth" is ${max} at most`);
  const { userId, tenantId } = sessionUser(ctx);
  const offset = await offsetOf(cursor);
  const network = ctx.get(REFERRAL_NETWORK);
  const [members, levels] = await Promise.all([network.downline(tenantId, userId, { limit: PAGE + 1, offset, ...(depth === 'all' ? {} : { depth }) }), network.levels(tenantId, userId)]);
  const page = members.slice(0, PAGE);
  const counted = depth === 'all' ? levels : levels.filter((l) => l.depth === depth);
  return {
    depth: depth === 'all' ? null : depth,
    people: await peopleView(ctx, tenantId, userId, page),
    total: counted.reduce((n, l) => n + l.count, 0),
    currency: currencyOf(ctx),
    cursor: members.length > PAGE ? offsetCursor(offset + PAGE) : null,
  };
}

/** The network of `readerId` in columns. The walk gives the levels in order, so each inviter comes before the invited. */
async function treePeople(ctx: RequestContext, tenantId: string, readerId: string): Promise<TreePeople> {
  const found = await ctx.get(REFERRAL_NETWORK).downline(tenantId, readerId, { limit: TREE_PEOPLE_MAX + 1 });
  const kept = found.slice(0, TREE_PEOPLE_MAX);
  const [names, values] = await Promise.all([
    peopleOf(ctx).names(
      tenantId,
      kept.map((m) => m.userId),
    ),
    ctx.get(REWARD_READER).valueBySource(tenantId, readerId),
  ]);
  const indexOf = new Map(kept.map((m, i) => [m.claimId, i]));
  return {
    ids: kept.map((m) => m.claimId),
    parent: kept.map((m) => (m.parentId === null ? -1 : (indexOf.get(m.parentId) ?? -1))),
    depth: kept.map((m) => m.depth),
    pending: kept.map((m) => m.pending),
    name: kept.map((m) => names.get(m.userId) ?? null),
    valueMinor: kept.map((m) => values.get(m.userId) ?? 0),
    currency: currencyOf(ctx),
    truncated: found.length > TREE_PEOPLE_MAX,
  };
}

const nowOf = (ctx: RequestContext): Date => (ctx.container.has(CLOCK) ? ctx.get(CLOCK) : systemClock).date();

/** `GET /v1/referrals/rates`: the rates in force, also for a guest. */
export async function referralRates({ ctx }: HandlerArgs): Promise<ReferralRates> {
  const tenantId = requestTenant(ctx);
  if (tenantId === undefined) throw new HttpError(400, 'referrals.tenant.missing', 'The request names no tenant');
  return { rates: await ctx.get(REFERRAL_RATES).at(tenantId, nowOf(ctx)) };
}

/** `GET /v1/referrals/tree?people=`: the people, pending people, rate in force and earnings of each level, and with `people=1` the people in columns. */
export async function referralTree({ ctx, input }: HandlerArgs): Promise<ReferralTree> {
  const asked = parseInput(treeInput, input).people !== undefined;
  const { userId, tenantId } = sessionUser(ctx);
  const [rates, levels, earned, people] = await Promise.all([
    ctx.get(REFERRAL_RATES).at(tenantId, nowOf(ctx)),
    ctx.get(REFERRAL_NETWORK).levels(tenantId, userId),
    ctx.get(REWARD_READER).byLevel(tenantId, userId),
    asked ? treePeople(ctx, tenantId, userId) : undefined,
  ]);
  return {
    levels: rates.map((rate, i) => {
      const depth = i + 1;
      const level = levels.find((l) => l.depth === depth);
      return { depth, rate, people: level?.count ?? 0, pending: level?.pending ?? 0, earned: earned.get(depth) ?? {} };
    }),
    ...(people === undefined ? {} : { people }),
  };
}

/** `GET /v1/referrals/people/:id?cursor=`: one person and one page of the reward lines from them. 404 outside the network. */
export async function referralPerson({ ctx, input }: HandlerArgs): Promise<PersonAnswer> {
  const { id, cursor } = parseInput(personInput, input);
  const { userId, tenantId } = sessionUser(ctx);
  const found = await peopleOf(ctx).personOf(tenantId, userId, id);
  if (found === null) throw new HttpError(404, 'referrals.person.not_found', 'No such person in your network');
  const [[person], lines] = await Promise.all([peopleView(ctx, tenantId, userId, [found]), rewardPage(ctx, tenantId, userId, { cursor, sourceUserId: found.userId })]);
  return { person: person as ReferralPerson, history: lines.history, currency: currencyOf(ctx), cursor: lines.cursor };
}
