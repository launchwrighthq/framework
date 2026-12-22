// What an operator does with the accounts: the list with its figures, the limits, enable, disable,
// a test and the removal.
import { type WriteOptions, withTx } from '@launchwrighthq/db';
import { readSelf, type TelegramMe } from '@launchwrighthq/telegram/mtproto';
import { and, eq } from 'drizzle-orm';
import { type AccountRow, accounts, type AccountState } from '../schema.mts';
import { AccountStore, type Lease } from './account-store.mts';
import { callOn, operatorError, sessionOf } from './call.mts';
import { type Day, dayOf, gapWaitMs, inFirstDay, readyAt } from './day.mts';
import type { UserbotsDeps } from './deps.mts';
import { sessionEnded, UserbotsError } from './errors.mts';
import { leaseEnd } from './meter.mts';
import { routeOf } from './route.mts';

/** The longest gap that a test waits for. The gap of an account that called just now can be longer. */
const TEST_WAIT_MS = 30_000;

/** The own limits of an account. Null takes the config value. */
export interface AccountLimits {
  lookupsPerDay: number | null;
  callsPerDay: number | null;
  gapSeconds: number | null;
}

/** An account as an operator sees it. It holds no session and no full phone number. */
export interface UserbotAccount {
  id: string;
  label: string;
  username: string | null;
  tgUserId: string;
  phoneHint: string;
  country: string | null;
  /** `resting` is an active account that waits for the end of a flood wait. */
  state: AccountState | 'resting';
  restUntil: Date | null;
  app: string;
  /** False when the pair of the app is gone. The account does not connect then. */
  appConfigured: boolean;
  /** A call holds the account now. */
  busy: boolean;
  day: Day;
  /** The account has the first-day share of its limits. */
  firstDay: boolean;
  limits: AccountLimits;
  lastOkAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  createdAt: Date;
}

export interface UserbotFigures {
  total: number;
  /** The active accounts with a lookup left, out of their rest. */
  ready: number;
  /** The day of every active account out of its rest. */
  lookups: { left: number; limit: number };
  calls: { left: number; limit: number };
  /** The accounts that an operator must look at: signed out, banned, or with a missing app. */
  attention: number;
}

const DEAD: ReadonlySet<AccountState> = new Set(['signed_out', 'banned']);

/** The accounts of the project for an operator. `remove` and `test` hold the lease of the account. */
export class UserbotAccounts {
  constructor(private readonly deps: UserbotsDeps) {}

  /** The names of the configured Telegram apps. */
  get apps(): string[] {
    return Object.keys(this.deps.settings.apps);
  }

  async list(): Promise<UserbotAccount[]> {
    return (await this.store.list()).map((row) => this.view(row));
  }

  /** Throws `userbots.account.unknown`. */
  async get(id: string): Promise<UserbotAccount> {
    return this.view(await this.row(id));
  }

  figures(list: readonly UserbotAccount[]): UserbotFigures {
    const open = list.filter((a) => a.state === 'active' && a.appConfigured);
    const sum = (kind: keyof Day): { left: number; limit: number } => ({
      left: open.reduce((n, a) => n + a.day[kind].left, 0),
      limit: open.reduce((n, a) => n + a.day[kind].limit, 0),
    });
    return {
      total: list.length,
      ready: open.filter((a) => a.day.lookup.left > 0).length,
      lookups: sum('lookup'),
      calls: sum('call'),
      attention: list.filter((a) => a.state === 'signed_out' || a.state === 'banned' || (a.state !== 'disabled' && !a.appConfigured)).length,
    };
  }

  /** Sets the own limits. A field that is absent keeps its value. */
  async setLimits(id: string, limits: Partial<AccountLimits>, opts: WriteOptions = {}): Promise<UserbotAccount> {
    const on = withTx(this, opts.tx, 'deps.db');
    if (Object.keys(limits).length === 0) return on.get(id);
    const [row] = await on.deps.db().update(accounts).set(limits).where(eq(accounts.id, id)).returning();
    if (row === undefined) throw unknownAccount(id);
    return this.view(row);
  }

  /** Lets a disabled account take calls again. An account with no session needs a new sign-in. */
  async enable(id: string, opts: WriteOptions = {}): Promise<UserbotAccount> {
    return withTx(this, opts.tx, 'deps.db').move(id, 'disabled', 'active');
  }

  /** Keeps an active account out of the pool. A call that runs now ends as usual. */
  async disable(id: string, opts: WriteOptions = {}): Promise<UserbotAccount> {
    return withTx(this, opts.tx, 'deps.db').move(id, 'active', 'disabled');
  }

  private async move(id: string, from: AccountState, to: AccountState): Promise<UserbotAccount> {
    const [row] = await this.deps
      .db()
      .update(accounts)
      .set({ state: to })
      .where(and(eq(accounts.id, id), eq(accounts.state, from)))
      .returning();
    if (row !== undefined) return this.view(row);
    const now = await this.row(id);
    if (now.state === to) return this.view(now);
    throw new UserbotsError('userbots.account.state', `The account is ${now.state}, not ${from}.${DEAD.has(now.state) ? ' Sign it in again.' : ''}`);
  }

  /** Connects the account and reads itself. It counts as one call and waits up to 30 s for the gap. */
  async test(id: string): Promise<{ me: TelegramMe; account: UserbotAccount }> {
    const row = await this.row(id);
    const now = this.deps.clock.date();
    if (DEAD.has(row.state) || row.sessionEnc === null) throw new UserbotsError('userbots.account.session', 'The account has no session. Sign it in again.');
    const wait = gapWaitMs(row, this.deps.settings, now, 0);
    if ((row.restUntil !== null && row.restUntil > now) || wait > TEST_WAIT_MS) throw this.busy(row, now);
    const lease = await this.leaseAny(row, now);
    try {
      const me = await callOn<TelegramMe>(this.deps, lease, { first: 'call', outcome: (self) => ({ username: self.username }) }, (_link, { raw }) => readSelf(raw));
      return { me, account: await this.get(id) };
    } catch (err) {
      throw operatorError(err);
    }
  }

  /**
   * Signs the account out of Telegram and deletes its row. Throws `userbots.sign_out.unconfirmed`
   * when Telegram does not confirm, and keeps the row. With `force`, it deletes the row alone, and
   * the session stays alive in Telegram.
   */
  async remove(id: string, opts: { force?: boolean } = {}): Promise<{ signedOut: boolean }> {
    const row = await this.row(id);
    const now = this.deps.clock.date();
    const lease = await this.leaseAny(row, now);
    const signOut = lease.row.sessionEnc !== null && opts.force !== true;
    if (signOut) await this.signOut(lease);
    await this.deps
      .db()
      .delete(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.leasedBy, lease.holder)));
    await this.deps.exits().release(id);
    this.deps.log?.info('userbots.account.removed', { accountId: id, signedOut: signOut });
    return { signedOut: signOut || lease.row.sessionEnc === null };
  }

  /** A session that Telegram ended before counts as signed out. */
  private async signOut(lease: Lease): Promise<void> {
    const { row } = lease;
    try {
      const session = sessionOf(this.deps, row);
      const route = await routeOf(this.deps, row);
      await route.signIn((steps) => steps.signOut(session));
    } catch (err) {
      if (sessionEnded(err)) return;
      await this.store.release(lease, this.deps.clock.date());
      const { telegram, seconds } = err as { telegram?: string | null; seconds?: number | null };
      throw new UserbotsError('userbots.sign_out.unconfirmed', 'Telegram did not confirm the sign-out, so the session can still be alive. The account is kept.', {
        cause: err,
        telegram: telegram ?? null,
        seconds: seconds ?? null,
      });
    }
  }

  private async leaseAny(row: AccountRow, now: Date): Promise<Lease> {
    const lease = await this.store.leaseAny(row.id, now, leaseEnd(this.deps, now));
    if (lease !== undefined) return lease;
    throw this.busy(await this.row(row.id), now);
  }

  private busy(row: AccountRow, now: Date): UserbotsError {
    return new UserbotsError('userbots.account.busy', 'The account is in use or must wait. Try again later.', { readyAt: readyAt(row, 'call', now, this.deps.settings) });
  }

  private get store(): AccountStore {
    return new AccountStore(this.deps.db());
  }

  private async row(id: string): Promise<AccountRow> {
    const row = await this.store.find(id);
    if (row === undefined) throw unknownAccount(id);
    return row;
  }

  private view(row: AccountRow): UserbotAccount {
    const { settings, clock } = this.deps;
    const now = clock.date();
    const resting = row.state === 'active' && row.restUntil !== null && row.restUntil > now;
    const appConfigured = Object.hasOwn(settings.apps, row.app);
    return {
      id: row.id,
      label: row.label,
      username: row.username,
      tgUserId: row.tgUserId,
      phoneHint: row.phoneHint,
      country: row.country,
      state: resting ? 'resting' : row.state,
      restUntil: resting ? row.restUntil : null,
      app: row.app,
      appConfigured,
      busy: row.leasedUntil !== null && row.leasedUntil > now,
      day: dayOf(row, now, settings),
      firstDay: inFirstDay(row, now),
      limits: { lookupsPerDay: row.lookupsPerDay, callsPerDay: row.callsPerDay, gapSeconds: row.gapSeconds },
      lastOkAt: row.lastOkAt,
      lastError: appConfigured ? row.lastError : 'app_missing',
      lastErrorAt: row.lastErrorAt,
      createdAt: row.createdAt,
    };
  }
}

const unknownAccount = (id: string): UserbotsError => new UserbotsError('userbots.account.unknown', `No account ${id}.`);
