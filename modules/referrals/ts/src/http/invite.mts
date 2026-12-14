// The invite routes: the link of the session user with its share URLs and counters, and the two
// steps that the client reports.
import { DB } from '@launchwrighthq/db';
import type { HandlerArgs } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { shareLinks } from '../client/services/share.mts';
import type { InviteAnswer, InviteCountersAnswer, InviteOffer, ShareLinks } from '../client/services/types.mts';
import type { ReferralsConfig } from '../config.mts';
import { InviteCounterService, type InviteStep } from '../services/invite-counters.mts';
import { REFERRAL_CLAIMS, REFERRAL_LINKS, REFERRAL_NETWORK } from '../tokens.mts';
import { configOf, sessionUser } from './shared.mts';

/**
 * The share URLs of `token`: the web link on the origin of the request and `referrals.share.path`,
 * and the Mini App and bot links of `referrals.share.bot`. A format whose capture adapter is off,
 * or whose address the config lacks, gives null.
 */
function serverShare(token: string, origin: string, cfg: ReferralsConfig): ShareLinks {
  const { path, bot, app } = cfg.share;
  const all = shareLinks(token, { origin, path, ...(bot === null ? {} : { bot }), ...(app === null ? {} : { app }) });
  return { web: cfg.capture.web ? all.web : null, telegram: cfg.capture.telegram ? all.telegram : null, bot: cfg.capture.bot ? all.bot : null };
}

/** The offer that the claim of an invitee stores. A stored offer of another shape is a fault of the module that wrote it. */
function storedOffer(raw: Record<string, unknown> | null, claimId: string): InviteOffer | null {
  if (raw === null) return null;
  const { kind, label, fields } = raw;
  if (typeof kind !== 'string' || typeof label !== 'string' || typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
    throw new LaunchwrightError('referrals.claim.offer', `The offer of claim ${claimId} has no kind, label and fields.`, { context: { claimId } });
  }
  return { kind, label, fields: fields as Record<string, unknown> };
}

/**
 * `GET /v1/referrals/invite`: the permanent link of the user (made on the first call), its share
 * URLs, the offer that the user took when it joined through a link, the people of level 1 and the
 * two counters.
 */
export async function getInvite({ ctx }: HandlerArgs): Promise<InviteAnswer> {
  const { userId, tenantId } = sessionUser(ctx);
  const link = await ctx.get(REFERRAL_LINKS).getOrCreate(tenantId, userId);
  const [levels, counts, claim] = await Promise.all([
    ctx.get(REFERRAL_NETWORK).levels(tenantId, userId),
    new InviteCounterService(ctx.get(DB)).counts(tenantId, userId),
    ctx.get(REFERRAL_CLAIMS).ofInvitee(tenantId, userId),
  ]);
  const first = levels.find((l) => l.depth === 1) ?? { count: 0, pending: 0 };
  const offer = claim === undefined ? null : storedOffer(claim.offer, claim.id);
  return { token: link.token, share: serverShare(link.token, ctx.url.origin, configOf(ctx)), offer, joined: first.count - first.pending, waiting: first.pending, ...counts };
}

async function step(args: HandlerArgs, name: InviteStep): Promise<InviteCountersAnswer> {
  const { userId, tenantId } = sessionUser(args.ctx);
  return new InviteCounterService(args.ctx.get(DB)).add(tenantId, userId, name);
}

/** `POST /v1/referrals/invite/opened`: the invite sheet opened once. */
export const inviteOpened = (args: HandlerArgs): Promise<InviteCountersAnswer> => step(args, 'opened');

/** `POST /v1/referrals/invite/shared`: the client handed the link on once. */
export const inviteShared = (args: HandlerArgs): Promise<InviteCountersAnswer> => step(args, 'shared');
