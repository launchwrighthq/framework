// Claims: one per invitee, written in the transaction that creates the invitee, then moved only as
// `states.mts` allows. A refusal writes no row.
import type { Place } from '@launchwrighthq/auth/schema';
import { visitors } from '@launchwrighthq/auth/schema';
import { asTenant, type Db, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, type EventBus, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, gt, gte, isNull, or } from 'drizzle-orm';
import { type ClaimPayload, referralClaimed, referralConfirmed, referralRejected } from '../events.mts';
import { type ClaimRow, type ClaimState, claims } from '../schema.mts';
import type { ArrivalReferral, HeldReferral } from './adapters.mts';
import type { LinkService } from './links.mts';
import type { Qualifier } from './qualifiers.mts';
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

export interface ClaimDeps {
  links: LinkService;
  signals: NamedRegistry<FraudSignal>;
  qualifiers: NamedRegistry<Qualifier>;
  /** The qualifier of the claims of user links. */
  qualifier: string;
  /** The claim window in days. */
  claimWindow: number;
  /** Cancels the rewards through a confirmed claim that is rejected. */
  rewards: Pick<RewardService, 'cancelThroughClaim'>;
  events?: EventBus;
  clock?: Clock;
}

/** The claims that one page of the sweep reads. */
const SWEEP_PAGE = 500;
const DAY_MS = 86_400_000;

const refused = (outcome: ClaimOutcome): ClaimResult => ({ outcome, claim: null });

/** The fields that every claim event carries. */
export const payloadOf = (c: ClaimRow): ClaimPayload => ({ claimId: c.id, tenantId: c.tenantId, inviterId: c.inviterId, inviteeId: c.inviteeId, partnerLinkId: c.partnerLinkId });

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
    const params = { ...r.params, ...(r.code !== undefined ? { link_code: String(r.code) } : {}) };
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
        clickId: r.clickId ?? null,
        params: Object.keys(params).length > 0 ? params : null,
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

  /** An operator releases a `held` claim to `pending`. */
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

  /**
   * Asks the qualifier of `referrals.qualifier` about each pending claim of a user link that is
   * inside the claim window, page by page, and confirms each one that qualifies. Gives the count.
   */
  async sweep(): Promise<number> {
    const qualifier = this.deps.qualifiers.get(this.deps.qualifier);
    const now = this.now();
    const since = new Date(now.getTime() - this.deps.claimWindow * DAY_MS);
    let after: { at: Date; id: string } | undefined;
    let confirmed = 0;
    for (;;) {
      const page = await this.db
        .select()
        .from(claims)
        .where(
          and(
            eq(claims.state, 'pending'),
            isNull(claims.partnerLinkId),
            gte(claims.claimedAt, since),
            after === undefined ? undefined : or(gt(claims.claimedAt, after.at), and(eq(claims.claimedAt, after.at), gt(claims.id, after.id))),
          ),
        )
        .orderBy(asc(claims.claimedAt), asc(claims.id))
        .limit(SWEEP_PAGE);
      for (const claim of page) {
        if (!(await asTenant(claim.tenantId, () => qualifier.qualifies({ db: this.db, tenantId: claim.tenantId, claim, now })))) continue;
        if (await this.confirmIfPending(claim)) confirmed += 1;
      }
      const last = page.at(-1);
      if (page.length < SWEEP_PAGE || last === undefined) return confirmed;
      after = { at: last.claimedAt, id: last.id };
    }
  }

  /** Confirms a claim that the sweep read, unless an operator moved it since. */
  private async confirmIfPending(claim: ClaimRow): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [moved] = await tx
        .update(claims)
        .set({ state: 'confirmed', settledAt: this.now() })
        .where(and(eq(claims.id, claim.id), eq(claims.state, 'pending')))
        .returning();
      if (moved === undefined) return false;
      await this.deps.events?.emit(referralConfirmed, payloadOf(moved), { tx });
      return true;
    });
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
      .set({ state: to, settledAt: to === 'pending' ? null : this.now(), ...(extra.reason !== undefined ? { reason: extra.reason } : {}) })
      .where(eq(claims.id, claimId))
      .returning();
    const out = moved as ClaimRow;
    if (from === 'confirmed') await this.deps.rewards.cancelThroughClaim(out, { tx });
    if (to === 'confirmed') await this.deps.events?.emit(referralConfirmed, payloadOf(out), { tx });
    if (to === 'rejected') await this.deps.events?.emit(referralRejected, { ...payloadOf(out), from, reason: extra.reason ?? '', actorId: extra.actorId ?? '' }, { tx });
    return out;
  }
}
