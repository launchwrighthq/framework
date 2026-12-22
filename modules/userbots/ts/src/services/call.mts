// One call on a leased account: the exit, the gap, the counter, the connection, the outcome on the
// account and the end of the lease.
import { allowOnly, TelegramCallError, type TelegramLink } from '@launchwrighthq/telegram/mtproto';
import type { AccountRow } from '../schema.mts';
import { AccountStore, type Lease, type Outcome } from './account-store.mts';
import type { CallKind } from './day.mts';
import { aadOf, type UserbotsDeps } from './deps.mts';
import { accountFault, unusableName, UserbotsError } from './errors.mts';
import { FaultWatch } from './fault-watch.mts';
import { READ_METHODS, type UserbotLink, userbotLink } from './link.mts';
import { Meter } from './meter.mts';
import { PeerStore } from './peer-store.mts';
import { routeOf } from './route.mts';

export interface CallOptions<T> {
  /** What the first request of the call costs. */
  first: CallKind;
  /** More facts for the account after a success. */
  outcome?: (value: T) => Outcome;
}

/** `link` is the public link of a run. `raw` is the same connection with the same request list. */
export type CallBody<T> = (link: UserbotLink, tools: { raw: TelegramLink; meter: Meter }) => Promise<T>;

/** What a failed call leaves on the account. */
async function failure(deps: UserbotsDeps, store: AccountStore, lease: Lease, err: unknown): Promise<Outcome> {
  const now = deps.clock.date();
  const fault = accountFault(err);
  if (fault === undefined) {
    const error = unusableName(err);
    return error === undefined ? {} : { error };
  }
  if (fault.kind === 'no_answer') return { error: fault.name };
  if (fault.kind === 'rest') {
    const seconds = fault.seconds ?? deps.settings.restMinutes * 60;
    return { error: fault.name, restUntil: new Date(now.getTime() + seconds * 1000) };
  }
  const { kind, name } = fault;
  if (await store.lose(lease, { kind, name }, now, deps.events)) deps.log?.warn('userbots.account.lost', { accountId: lease.row.id, state: kind, reason: name });
  return {};
}

/** The session of an account. Throws `userbots.account.sealed` when the key of the app does not open it. */
export function sessionOf(deps: UserbotsDeps, row: Pick<AccountRow, 'id' | 'sessionEnc'>): string {
  if (row.sessionEnc === null) throw new UserbotsError('userbots.account.session', 'The account has no session. Sign it in again.');
  try {
    return deps.box().open(row.sessionEnc, aadOf('accounts', 'session', row.id));
  } catch (cause) {
    throw new UserbotsError('userbots.account.sealed', 'The key of secrets.sealed does not open the stored session. Sign the account in again.', { cause });
  }
}

/**
 * Runs `body` on the leased account and gives the lease back. A fault of the account changes its
 * state, also when `body` catches or wraps the error. The counter rises before the connection opens.
 */
export async function callOn<T>(deps: UserbotsDeps, lease: Lease, opts: CallOptions<T>, body: CallBody<T>): Promise<T> {
  const store = new AccountStore(deps.db());
  const { row } = lease;
  const watch = new FaultWatch();
  let outcome: Outcome = {};
  try {
    const session = sessionOf(deps, row);
    const route = await routeOf(deps, row);
    const meter = new Meter(deps, store, lease);
    await meter.pay(opts.first);
    const link = await route.connect(session);
    try {
      const raw = allowOnly(watch.over(link), [...READ_METHODS, ...deps.settings.allow]);
      const value = await meter.hold(body(userbotLink({ raw, account: row, peers: new PeerStore(deps.db()), meter, clock: deps.clock, paidLookup: opts.first === 'lookup' }), { raw, meter }));
      if (watch.fault === undefined) outcome = { ok: true, ...opts.outcome?.(value) };
      return value;
    } finally {
      const renewed = link.save();
      if (renewed !== '' && renewed !== session) outcome = { ...outcome, sessionEnc: deps.box().seal(renewed, aadOf('accounts', 'session', row.id)) };
      await link.close();
    }
  } catch (err) {
    const thrown = watch.behind(err);
    if (watch.fault === undefined) outcome = { ...outcome, ...(watch.answered ? { ok: true } : await failure(deps, store, lease, thrown)) };
    throw thrown;
  } finally {
    if (watch.fault !== undefined) outcome = { ...outcome, ...(await failure(deps, store, lease, watch.fault)) };
    await store.release(lease, deps.clock.date(), outcome);
  }
}

/** The error of a call for an operator: a code per meaning, with the name and the wait of Telegram. */
export function operatorError(err: unknown): unknown {
  const fault = accountFault(err);
  if (fault === undefined) {
    if (!(err instanceof TelegramCallError)) return err;
    return new UserbotsError('userbots.telegram.refused', `Telegram refused the request with ${err.telegram}.`, { cause: err, telegram: err.telegram });
  }
  if (fault.kind === 'no_answer') return new UserbotsError('userbots.telegram.no_answer', 'Telegram gave no answer.', { cause: err });
  if (fault.kind === 'rest') return new UserbotsError('userbots.telegram.flood_wait', 'Telegram asks this account to wait.', { cause: err, telegram: fault.name, seconds: fault.seconds });
  return new UserbotsError('userbots.account.lost', `Telegram ended this account or its session with ${fault.name}.`, { cause: err, telegram: fault.name });
}
