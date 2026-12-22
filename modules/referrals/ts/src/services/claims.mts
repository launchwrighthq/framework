// Claims: one per invitee, written in the transaction that creates the invitee, then moved only as
// `states.mts` allows. A refusal writes no row.
import type { Place } from '@launchwrighthq/auth/schema';
import { visitors } from '@launchwrighthq/auth/schema';
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { systemClock } from '@launchwrighthq/kernel';
import { and, eq } from 'drizzle-orm';
import { referralClaimed, referralConfirmed, referralRejected } from '../events.mts';
import { type ClaimRow, type ClaimState, claims } from '../schema.mts';
import type { ArrivalReferral, HeldReferral } from './adapters.mts';
import { ClaimConfirmation, type ConfirmationDeps, payloadOf } from './claim-confirmation.mts';
import type { LinkDetailsReader } from './link-details.mts';
import { applyLinkParams } from './link-params.mts';
import type { LinkRow, LinkService } from './links.mts';
import type { NamedRegistry } from './registry.mts';
import type { RewardService } from './rewards.mts';
import type { FraudSignal } from './signals.mts';
import { assertMove, type Mover } from './states.mts';

/** What a claim did: the state of the new row, or the refusal that wrote no row. */
export type ClaimOutcome = 'pending' | 'held' | 'unknown_link' | 'not_new_user' | 'self_referral' | 'already_claimed';

export interface ClaimInput {
  tenantId: string;
  inviteeId: string;
  /** True only when the caller created the invitee in this transaction. */
  isNewUser: boolean;
  referral: ArrivalReferral;
  visitorId?: string | null;
  place?: Place;
}

export interface ClaimResult {
  outcome: ClaimOutcome;
  /** The new row. Null for each refusal. */
  claim: ClaimRow | null;
}

/** The facts of the user-created hook of `auth` that a claim reads. */
export interface NewUser {
  tx: Db;
  tenantId: string;
  userId: string;
  visitorId: string | null;
  place: Place;
}

export interface ClaimDeps extends ConfirmationDeps {
  links: LinkService;
  /** The reader of the parameter table of a link. Absent or undefined: a claim keeps what the arrival carried. */
  details?: () => LinkDetailsReader | undefined;
  signals: NamedRegistry<FraudSignal>;
  /** Cancels the rewards through a confirmed claim that is rejected. */
  rewards: Pick<RewardService, 'cancelThroughClaim'>;
}

const refused = (outcome: ClaimOutcome): ClaimResult => ({ outcome, claim: null });

export class ClaimService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: ClaimDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /**
   * Writes the claim of an invitee who arrived with `referral`. Refusals, in order, write no row:
   * `unknown_link`, `not_new_user`, `self_referral`, and `already_claimed` when the UNIQUE on the
   * invitee refuses the insert. A fired fraud signal makes the claim `held`, else it is `pending`.
   */
  async claim(input: ClaimInput, opts: WriteOptions = {}): Promise<ClaimResult> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.claim(input, { tx }));
    const tx = opts.tx;
    const link = await this.deps.links.hold(input.tenantId, input.referral.token, { tx });
    if (link === undefined) return refused('unknown_link');
    if (!input.isNewUser) return refused('not_new_user');
    if (link.ownerId === input.inviteeId) return refused('self_referral');
    const now = this.now();
    const ctx = { tx, tenantId: input.tenantId, inviterId: link.ownerId, inviteeId: input.inviteeId, visitorId: input.visitorId ?? null, place: input.place ?? {}, link, now };
    const signals: string[] = [];
    for (const signal of this.deps.signals.list()) if (await asTenant(input.tenantId, () => signal.fires(ctx))) signals.push(signal.name);
    const r = input.referral;
    const [row] = await tx
      .insert(claims)
      .values({
        tenantId: input.tenantId,
        inviterId: link.ownerId,
        inviteeId: input.inviteeId,
        linkToken: link.token,
        partnerLinkId: link.kind === 'partner' ? link.partnerLinkId : null,
        state: signals.length > 0 ? 'held' : 'pending',
        signals,
        ...(await this.carried(link, r, tx)),
        landingId: r.landingId ?? null,
        variant: r.variant ?? null,
        language: r.language ?? null,
        claimedAt: now,
      })
      .onConflictDoNothing({ target: claims.inviteeId })
      .returning();
    if (row === undefined) return refused('already_claimed');
    await this.deps.events?.emit(referralClaimed, { ...payloadOf(row), state: row.state as ClaimState, signals }, { tx });
    return { outcome: row.state as 'pending' | 'held', claim: row };
  }

  /** What the claim keeps of the arrival: the parameter table of the link decides, and `link_code` names the code of the payload. */
  private async carried(link: LinkRow, r: ArrivalReferral, tx: Db): Promise<Pick<ClaimRow, 'clickId' | 'params' | 'paramsMissing'>> {
    const table = (await this.deps.details?.()?.params(link, { tx })) ?? null;
    const kept = table === null ? { clickId: r.clickId ?? null, params: r.params ?? null, missing: null } : applyLinkParams(table, r);
    const params = { ...kept.params, ...(r.code !== undefined ? { link_code: String(r.code) } : {}) };
    return { clickId: kept.clickId, params: Object.keys(params).length > 0 ? params : null, paramsMissing: kept.missing };
  }

  /** The claim of a user that `auth` created: the referral that its visitor holds, in the transaction of the user. */
  async claimNewUser(user: NewUser): Promise<ClaimResult | null> {
    if (user.visitorId === null) return null;
    const [row] = await user.tx
      .select({ referral: visitors.referral })
      .from(visitors)
      .where(and(eq(visitors.tenantId, user.tenantId), eq(visitors.id, user.visitorId)))
      .limit(1);
    const held = (row?.referral ?? null) as HeldReferral | null;
    if (held === null) return null;
    return this.claim({ tenantId: user.tenantId, inviteeId: user.userId, isNewUser: true, referral: held, visitorId: user.visitorId, place: user.place }, { tx: user.tx });
  }

  /** The confirm of a qualifier, or of the module that made a partner link: `pending` to `confirmed`. */
  confirm(tenantId: string, claimId: string, opts: WriteOptions = {}): Promise<ClaimRow> {
    return this.move(tenantId, claimId, 'confirmed', 'system', {}, opts);
  }

  /** An operator rejects a claim with a reason. The unclaimed rewards that came through it are cancelled with it. */
  async reject(tenantId: string, claimId: string, by: { actorId: string; reason: string }, opts: WriteOptions = {}): Promise<ClaimRow> {
    if (by.reason.trim() === '') throw new HttpError(400, 'referrals.claim.reason', 'A rejection needs a reason.');
    return this.move(tenantId, claimId, 'rejected', 'operator', by, opts);
  }

  /** An operator releases a `held` claim to `pending`. The claim window starts again. */
  release(tenantId: string, claimId: string, opts: WriteOptions = {}): Promise<ClaimRow> {
    return this.move(tenantId, claimId, 'pending', 'operator', {}, opts);
  }

  /** One claim, or 404 `referrals.claim.unknown`. */
  async get(tenantId: string, claimId: string): Promise<ClaimRow> {
    const [row] = await this.db
      .select()
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), eq(claims.id, claimId)))
      .limit(1);
    if (row === undefined) throw new HttpError(404, 'referrals.claim.unknown', 'The claim does not exist.', { context: { claimId } });
    return row;
  }

  /** The claim of an invitee, or undefined. */
  async ofInvitee(tenantId: string, inviteeId: string): Promise<ClaimRow | undefined> {
    const [row] = await this.db
      .select()
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), eq(claims.inviteeId, inviteeId)))
      .limit(1);
    return row;
  }

  /** Confirms each pending claim of a user link that qualifies, as `ClaimConfirmation.sweep`. Gives the count. */
  sweep(): Promise<number> {
    return new ClaimConfirmation(this.db, this.deps).sweep();
  }

  /** Moves a claim under a row lock, so two moves never both read the old state. */
  private async move(tenantId: string, claimId: string, to: ClaimState, by: Mover, extra: { actorId?: string; reason?: string }, opts: WriteOptions): Promise<ClaimRow> {
    if (opts.tx === undefined) return this.db.transaction((tx) => this.move(tenantId, claimId, to, by, extra, { tx }));
    const tx = opts.tx;
    const [row] = await tx
      .select()
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), eq(claims.id, claimId)))
      .limit(1)
      .for('update');
    if (row === undefined) throw new HttpError(404, 'referrals.claim.unknown', 'The claim does not exist.', { context: { claimId } });
    const from = row.state as ClaimState;
    assertMove(from, to, by);
    const [moved] = await tx
      .update(claims)
      .set({ state: to, ...(to === 'pending' ? { settledAt: null, releasedAt: this.now() } : { settledAt: this.now() }), ...(extra.reason !== undefined ? { reason: extra.reason } : {}) })
      .where(eq(claims.id, claimId))
      .returning();
    const out = moved as ClaimRow;
    if (from === 'confirmed') await this.deps.rewards.cancelThroughClaim(out, { tx });
    if (to === 'confirmed') await this.deps.events?.emit(referralConfirmed, payloadOf(out), { tx });
    if (to === 'rejected') await this.deps.events?.emit(referralRejected, { ...payloadOf(out), from, reason: extra.reason ?? '', actorId: extra.actorId ?? '' }, { tx });
    return out;
  }
}
