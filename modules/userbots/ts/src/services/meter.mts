// The time and the price of one call: it pays each request group from the day of the account, moves
// the end of the lease, and stops the call when the lease ends.
import type { AccountRow } from '../schema.mts';
import type { AccountStore, Lease } from './account-store.mts';
import { type CallKind, dayOf, gapWaitMs, readyAt } from './day.mts';
import type { UserbotsDeps } from './deps.mts';
import { UserbotsError } from './errors.mts';

/** A close ends after 5 s, so a call stops this long before its lease ends. */
const CLOSE_MS = 5_000;
/** A request ends after 10 s, so none starts later than this before the end of the lease. */
const LAST_REQUEST_MS = 10_000 + CLOSE_MS;
/** A timer of Node holds 24 days at most, and `leaseSeconds` has no upper limit. */
const LONGEST_SLEEP_MS = 86_400_000;

/** The end of a lease that starts at `now`. The wait for a gap moves it. */
export const leaseEnd = (deps: UserbotsDeps, now: Date): Date => new Date(now.getTime() + deps.settings.leaseSeconds * 1000);

const leaseOver = (): UserbotsError => new UserbotsError('userbots.lease.over', 'The call held its account longer than userbots.leaseSeconds.');

export class Meter {
  private row: AccountRow;
  private until: Date;
  private over = false;

  constructor(
    private readonly deps: UserbotsDeps,
    private readonly store: AccountStore,
    private readonly lease: Lease,
  ) {
    this.row = lease.row;
    this.until = lease.until;
  }

  /**
   * Waits for the gap, then counts one call. The lease then runs `leaseSeconds` from now. Throws
   * `userbots.account.limit` when the day has none left.
   */
  async pay(kind: CallKind): Promise<void> {
    const { clock, settings, random = Math.random } = this.deps;
    this.refuseOver();
    const wait = gapWaitMs(this.row, settings, clock.date(), random());
    if (wait > 0) {
      await this.moveEnd(new Date(clock.now() + wait));
      await clock.sleep(wait);
      this.refuseOver();
    }
    const now = clock.date();
    if (dayOf(this.row, now, settings)[kind].left <= 0) {
      throw new UserbotsError('userbots.account.limit', `The account has no ${kind} left today.`, { readyAt: readyAt({ ...this.row, leasedUntil: null }, kind, now, settings) });
    }
    const until = leaseEnd(this.deps, now);
    const counted = await this.store.count(this.lease, kind, now, until);
    if (counted === undefined) throw leaseOver();
    this.row = counted;
    this.until = until;
  }

  /** Throws when the lease ends before a request can finish: another server may take the account then. */
  check(): void {
    this.refuseOver();
    if (this.deps.clock.now() + LAST_REQUEST_MS > this.until.getTime()) throw leaseOver();
  }

  /** Gives the result of `work`, or throws `userbots.lease.over` before the lease ends. After it, no request can start. */
  async hold<T>(work: Promise<T>): Promise<T> {
    const done = new AbortController();
    try {
      return await Promise.race([work, this.expire(done.signal)]);
    } finally {
      this.over = true;
      done.abort();
    }
  }

  private refuseOver(): void {
    if (this.over) throw leaseOver();
  }

  private async expire(signal: AbortSignal): Promise<never> {
    const { clock } = this.deps;
    for (;;) {
      const left = this.until.getTime() - CLOSE_MS - clock.now();
      if (left <= 0) throw leaseOver();
      await clock.sleep(Math.min(left, LONGEST_SLEEP_MS), signal);
    }
  }

  /** The lease holds through a gap that ends at `start`, and `leaseSeconds` after it. */
  private async moveEnd(start: Date): Promise<void> {
    const until = leaseEnd(this.deps, start);
    if (!(await this.store.extend(this.lease, until))) throw leaseOver();
    this.until = until;
  }
}
