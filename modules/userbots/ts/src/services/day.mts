// The day, the gap and the choice of an account, as pure functions of its row and the time.
import type { UserbotsConfig } from '../config.mts';
import type { AccountRow } from '../schema.mts';

/** `lookup` resolves a username. `call` is every other read. Each has its own daily limit. */
export type CallKind = 'lookup' | 'call';

export type Limits = Pick<UserbotsConfig, 'lookupsPerDay' | 'callsPerDay' | 'gapSeconds' | 'firstDayShare'>;

type DayFields = Pick<AccountRow, 'usageDay' | 'lookupsToday' | 'callsToday' | 'lookupsPerDay' | 'callsPerDay' | 'createdAt'>;
type GapFields = Pick<AccountRow, 'lastCallAt' | 'gapSeconds'>;
type ReadyFields = DayFields & GapFields & Pick<AccountRow, 'restUntil' | 'leasedUntil'>;

export interface Quota {
  used: number;
  limit: number;
  left: number;
}
export type Day = Readonly<Record<CallKind, Quota>>;

export const DAY_MS = 86_400_000;

/** The UTC day of `now`, as `YYYY-MM-DD`. */
export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

const firstDayEnd = (account: Pick<AccountRow, 'createdAt'>): number => account.createdAt.getTime() + DAY_MS;

export const inFirstDay = (account: Pick<AccountRow, 'createdAt'>, now: Date): boolean => now.getTime() < firstDayEnd(account);

/** The counters and the limits of today. A counter of an earlier day is 0. The clock of another server can be ahead, so a later day counts as today. */
export function dayOf(account: DayFields, now: Date, limits: Limits): Day {
  const today = account.usageDay !== null && account.usageDay >= utcDay(now);
  const share = inFirstDay(account, now) ? limits.firstDayShare : 1;
  const quota = (count: number, own: number | null, base: number): Quota => {
    const used = today ? count : 0;
    const limit = Math.floor((own ?? base) * share);
    return { used, limit, left: Math.max(0, limit - used) };
  };
  return {
    lookup: quota(account.lookupsToday, account.lookupsPerDay, limits.lookupsPerDay),
    call: quota(account.callsToday, account.callsPerDay, limits.callsPerDay),
  };
}

export const gapMsOf = (account: Pick<AccountRow, 'gapSeconds'>, limits: Limits): number => (account.gapSeconds ?? limits.gapSeconds) * 1000;

/** The milliseconds until the next call. `random` gives 0 to 1 and stretches the gap by a factor from 1 to 2. */
export function gapWaitMs(account: GapFields, limits: Limits, now: Date, random: number): number {
  if (account.lastCallAt === null) return 0;
  return Math.max(0, account.lastCallAt.getTime() + gapMsOf(account, limits) * (1 + random) - now.getTime());
}

/** A candidate of a call. `holdsPeer` is true when the account resolved the target of the call. */
export type Candidate<A> = A & { holdsPeer: boolean };

/** What a call needs of an account. */
export interface CallNeed {
  kind: CallKind;
  /** The call reads a target that the account must know. An account that does not know it spends a lookup too. */
  target: boolean;
}

export function hasRoom(account: Candidate<DayFields>, need: CallNeed, now: Date, limits: Limits): boolean {
  const day = dayOf(account, now, limits);
  return day[need.kind].left > 0 && (!need.target || account.holdsPeer || day.lookup.left > 0);
}

/**
 * The account for a call: first one that resolved the target, because it spends no lookup. Then the
 * one whose gap ends first, then the one with the most lookups left.
 */
export function chooseAccount<A extends DayFields & GapFields>(candidates: ReadonlyArray<Candidate<A>>, need: CallNeed, now: Date, limits: Limits): Candidate<A> | undefined {
  const open = candidates
    .filter((a) => hasRoom(a, need, now, limits))
    .map((a) => ({ a, holds: need.target && a.holdsPeer ? 0 : 1, wait: gapWaitMs(a, limits, now, 0), left: dayOf(a, now, limits).lookup.left }));
  open.sort((x, y) => x.holds - y.holds || x.wait - y.wait || y.left - x.left);
  return open[0]?.a;
}

/** The end of the day limit: midnight UTC, or the end of the first day when that raises the limit before. */
function roomAt(account: DayFields, kind: CallKind, now: Date, limits: Limits): number {
  if (dayOf(account, now, limits)[kind].left > 0) return now.getTime();
  const midnight = Date.parse(`${utcDay(now)}T00:00:00.000Z`) + DAY_MS;
  const grown = firstDayEnd(account);
  if (grown > now.getTime() && grown < midnight && dayOf(account, new Date(grown), limits)[kind].left > 0) return grown;
  return midnight;
}

/** When the account can take a call of `kind`, `now` at the earliest. The stretch of the gap is not in it. */
export function readyAt(account: ReadyFields, kind: CallKind, now: Date, limits: Limits): Date {
  return new Date(
    Math.max(
      now.getTime() + gapWaitMs(account, limits, now, 0),
      account.restUntil?.getTime() ?? 0,
      account.leasedUntil?.getTime() ?? 0,
      roomAt(account, kind, now, limits),
    ),
  );
}

/** When the account can take the call that `need` describes. An account that does not know the target needs a lookup too. */
export function readyFor(account: Candidate<ReadyFields>, need: CallNeed, now: Date, limits: Limits): Date {
  const at = readyAt(account, need.kind, now, limits).getTime();
  return new Date(need.target && !account.holdsPeer ? Math.max(at, roomAt(account, 'lookup', now, limits)) : at);
}
