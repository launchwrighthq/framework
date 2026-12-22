// The sign-in of an account by phone. The database holds the open sign-in, so each step can run on
// another server. A code and a password are used for one request and never stored.
import { type Db, isSqlState, SQLSTATE, uuidv7, type WriteOptions } from '@launchwrighthq/db';
import { messageOf } from '@launchwrighthq/kernel';
import { type LoginDone, LoginError, type LoginNeedsPassword, type LoginSteps, pickApp } from '@launchwrighthq/telegram/mtproto';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { type AccountRow, accounts, type LoginRow, logins } from '../schema.mts';
import { sessionOf } from './call.mts';
import { aadOf, type UserbotsDeps } from './deps.mts';
import { sessionEnded, UserbotsError } from './errors.mts';
import { type Phone, phoneOf } from './phone.mts';
import { type Route, routeOf } from './route.mts';

/** Telegram ends a code after some minutes. An open sign-in lives as long. */
export const SIGN_IN_TTL_MS = 10 * 60_000;
/** A step ends in this time: a connect of 15 s, two requests of 10 s and a close of 5 s, then the sign-out of an old session in 30 s, with a margin. */
const STEP_MS = 90_000;

export type SignInStart = { label: string; phone: string } | { accountId: string };

export type SignInStep =
  | { next: 'code'; loginId: string; phoneHint: string; expiresAt: Date }
  | { next: 'password'; loginId: string; hint: string | null; expiresAt: Date }
  | { next: 'done'; loginId: string; accountId: string };

/** What a first step works on: a new account, or one that signs in again. */
interface Draft {
  id: string;
  accountId: string | null;
  label: string;
  phone: Phone;
  app: string;
}

/** What the end of a sign-in wrote. `replaced` is the account with the session that it had before. */
interface Stored {
  accountId: string;
  replaced?: AccountRow;
}

/** The sign-in steps. No step takes a transaction of the caller: a rollback would lose a session that Telegram opened. */
export class UserbotSignIn {
  constructor(private readonly deps: UserbotsDeps) {}

  /** Step 1: Telegram sends a code to the account. */
  async start(input: SignInStart, createdBy?: string): Promise<SignInStep> {
    const { deps } = this;
    const draft = await this.draft(input);
    const holder = { id: draft.accountId ?? draft.id, app: draft.app, country: draft.phone.country };
    try {
      const route = await routeOf(deps, holder);
      const sent = await this.step(route, (steps) => steps.start(draft.phone.number));
      const expiresAt = new Date(deps.clock.now() + SIGN_IN_TTL_MS);
      await deps
        .db()
        .insert(logins)
        .values({
          id: draft.id,
          label: draft.label,
          phoneEnc: deps.box().seal(draft.phone.number, aadOf('logins', 'phone', draft.id)),
          codeHashEnc: deps.box().seal(sent.codeHash, aadOf('logins', 'code_hash', draft.id)),
          sessionEnc: deps.box().seal(sent.session, aadOf('logins', 'session', draft.id)),
          app: draft.app,
          accountId: draft.accountId,
          createdBy: createdBy ?? null,
          expiresAt,
        });
      return { next: 'code', loginId: draft.id, phoneHint: draft.phone.hint, expiresAt };
    } catch (err) {
      if (draft.accountId === null) await deps.exits().release(draft.id);
      throw err;
    }
  }

  /** Step 2: the code. A wrong code keeps the sign-in open, and an expired one ends it. */
  async code(loginId: string, code: string): Promise<SignInStep> {
    return this.claimed(loginId, async (login) => {
      const { box } = this.deps;
      const phone = box().open(login.phoneEnc, aadOf('logins', 'phone', login.id));
      const codeHash = box().open(login.codeHashEnc, aadOf('logins', 'code_hash', login.id));
      const done = await this.step(await this.routeOfLogin(login, phone), (steps) => steps.code({ session: this.sessionOf(login), phone, codeHash, code: code.trim() }));
      return done.done ? this.finish(login, phoneOf(phone), done) : this.askPassword(login, done);
    });
  }

  /** Step 3: the password. Telegram checks it once, and it is dropped. */
  async password(loginId: string, password: string): Promise<SignInStep> {
    return this.claimed(loginId, async (login) => {
      const phone = this.deps.box().open(login.phoneEnc, aadOf('logins', 'phone', login.id));
      const done = await this.step(await this.routeOfLogin(login, phone), (steps) => steps.password({ session: this.sessionOf(login), password }));
      return this.finish(login, phoneOf(phone), done);
    });
  }

  /** Removes the expired sign-ins and gives back the exits of those that made no account. Job `userbots.sweep` runs it. */
  async sweep(opts: WriteOptions = {}): Promise<number> {
    const now = this.deps.clock.date();
    const gone = await (opts.tx ?? this.deps.db())
      .delete(logins)
      .where(and(lte(logins.expiresAt, now), or(isNull(logins.busyUntil), lte(logins.busyUntil, now))))
      .returning({ id: logins.id, accountId: logins.accountId });
    for (const login of gone) if (login.accountId === null) await this.deps.exits().release(login.id);
    return gone.length;
  }

  private async draft(input: SignInStart): Promise<Draft> {
    const { apps } = this.deps.settings;
    const random = pickApp(apps, this.deps.random);
    if (random === undefined) throw new UserbotsError('userbots.apps.none', 'No Telegram app is configured. Set TELEGRAM_APP0_ID and TELEGRAM_APP0_HASH.');
    const again = (row: AccountRow): Draft => ({
      id: uuidv7(),
      accountId: row.id,
      label: row.label,
      phone: phoneOf(this.phoneOfAccount(row)),
      app: Object.hasOwn(apps, row.app) ? row.app : random,
    });
    if ('accountId' in input) {
      const [row] = await this.deps.db().select().from(accounts).where(eq(accounts.id, input.accountId));
      if (row === undefined) throw new UserbotsError('userbots.account.unknown', `No account ${input.accountId}.`);
      return again(row);
    }
    const phone = phoneOf(input.phone);
    const label = input.label.trim();
    const [taken] = await this.deps.db().select().from(accounts).where(eq(accounts.label, label));
    if (taken === undefined) return { id: uuidv7(), accountId: null, label, phone, app: random };
    if (this.phoneOfAccount(taken) !== phone.number) throw labelTaken(label);
    return again(taken);
  }

  private phoneOfAccount(row: AccountRow): string {
    return this.deps.box().open(row.phoneEnc, aadOf('accounts', 'phone', row.id));
  }

  private sessionOf(login: LoginRow): string {
    return this.deps.box().open(login.sessionEnc, aadOf('logins', 'session', login.id));
  }

  private routeOfLogin(login: LoginRow, phone: string): Promise<Route> {
    return routeOf(this.deps, { id: login.accountId ?? login.id, app: login.app, country: phoneOf(phone).country });
  }

  /** Runs one step on Telegram. A `LoginError` becomes `userbots.sign_in.<code>`. */
  private async step<T>(route: Route, run: (steps: LoginSteps) => Promise<T>): Promise<T> {
    try {
      return await route.signIn(run);
    } catch (err) {
      if (!(err instanceof LoginError)) throw err;
      throw new UserbotsError(`userbots.sign_in.${err.code}`, MESSAGES[err.code], { cause: err, telegram: err.telegram, seconds: err.seconds });
    }
  }

  /** Runs one step on an open sign-in that no other step holds. */
  private async claimed(id: string, run: (login: LoginRow) => Promise<SignInStep>): Promise<SignInStep> {
    const db = this.deps.db();
    const now = this.deps.clock.date();
    const [login] = await db
      .update(logins)
      .set({ busyUntil: new Date(now.getTime() + STEP_MS) })
      .where(and(eq(logins.id, id), gt(logins.expiresAt, now), or(isNull(logins.busyUntil), lte(logins.busyUntil, now))))
      .returning();
    if (login === undefined) throw await this.closed(id, now);
    try {
      return await run(login);
    } catch (err) {
      if (err instanceof UserbotsError && err.code === 'userbots.sign_in.code_expired') await this.end(login);
      throw err;
    } finally {
      await db.update(logins).set({ busyUntil: null }).where(eq(logins.id, id));
    }
  }

  private async closed(id: string, now: Date): Promise<UserbotsError> {
    const [row] = await this.deps.db().select().from(logins).where(eq(logins.id, id));
    if (row === undefined) return new UserbotsError('userbots.sign_in.unknown', 'This sign-in is over. Start again.');
    if (row.expiresAt <= now) return new UserbotsError('userbots.sign_in.expired', 'This sign-in expired after 10 minutes. Start again to get a new code.');
    return new UserbotsError('userbots.sign_in.busy', 'Another step of this sign-in runs now.', { readyAt: row.busyUntil });
  }

  private async askPassword(login: LoginRow, answer: LoginNeedsPassword): Promise<SignInStep> {
    await this.deps
      .db()
      .update(logins)
      .set({ sessionEnc: this.deps.box().seal(answer.session, aadOf('logins', 'session', login.id)) })
      .where(eq(logins.id, login.id));
    return { next: 'password', loginId: login.id, hint: answer.hint, expiresAt: login.expiresAt };
  }

  /** Deletes the open sign-in, and gives its exit back when it made no account. */
  private async end(login: LoginRow, accountId: string | null = login.accountId): Promise<void> {
    await this.deps.db().delete(logins).where(eq(logins.id, login.id));
    if (accountId !== login.id && login.accountId === null) await this.deps.exits().release(login.id);
  }

  /** Stores the session on its account. A session that fits no account is signed out again. */
  private async finish(login: LoginRow, phone: Phone, done: LoginDone): Promise<SignInStep> {
    let stored: Stored;
    try {
      stored = await this.store(login, phone, done);
    } catch (err) {
      await this.signOut({ id: login.accountId ?? login.id, app: login.app, country: phone.country }, () => done.session);
      await this.end(login);
      throw err;
    }
    const { accountId, replaced } = stored;
    await this.end(login, accountId);
    // No row holds the old session any more, so this is the last moment to end it. A call that runs on it fails and moves on.
    if (replaced !== undefined) await this.signOut(replaced, () => sessionOf(this.deps, replaced));
    this.deps.log?.info('userbots.sign_in.done', { accountId, again: accountId !== login.id });
    return { next: 'done', loginId: login.id, accountId };
  }

  private async store(login: LoginRow, phone: Phone, done: LoginDone): Promise<Stored> {
    const write = (): Promise<Stored> => this.deps.db().transaction((tx) => this.write(tx, login, phone, done));
    try {
      return await write();
    } catch (err) {
      if (!isSqlState(err, SQLSTATE.uniqueViolation)) throw err;
      const [taken] = await this.deps.db().select().from(accounts).where(eq(accounts.label, login.label));
      if (taken !== undefined && taken.tgUserId !== done.me.id) throw labelTaken(login.label, err);
      // Another sign-in stored the same Telegram account at the same time: the second write refreshes its row.
      return write();
    }
  }

  private async write(tx: Db, login: LoginRow, phone: Phone, { session, me }: LoginDone): Promise<Stored> {
    const now = this.deps.clock.date();
    const [known] = await tx.select().from(accounts).where(eq(accounts.tgUserId, me.id)).for('update');
    if (login.accountId !== null && known?.id !== login.accountId) {
      throw new UserbotsError('userbots.sign_in.other_account', 'This phone number belongs to another Telegram account now. Add it as a new account.');
    }
    const id = known?.id ?? login.id;
    // A rest stays: only the end of the flood wait ends it.
    const fresh = {
      username: me.username,
      phoneEnc: this.deps.box().seal(phone.number, aadOf('accounts', 'phone', id)),
      phoneHint: phone.hint,
      country: phone.country,
      state: 'active' as const,
      sessionEnc: this.deps.box().seal(session, aadOf('accounts', 'session', id)),
      app: login.app,
      lastOkAt: now,
      lastError: null,
      lastErrorAt: null,
    };
    if (known === undefined) await tx.insert(accounts).values({ id, label: login.label, tgUserId: me.id, createdAt: now, ...fresh });
    else await tx.update(accounts).set(fresh).where(eq(accounts.id, id));
    return { accountId: id, ...(known?.sessionEnc ? { replaced: known } : {}) };
  }

  /** Signs out a session that no row holds. A failure leaves it alive in Telegram, and the log names the account. */
  private async signOut(account: Pick<AccountRow, 'id' | 'app' | 'country'>, session: () => string): Promise<void> {
    try {
      const route = await routeOf(this.deps, account);
      await route.signIn((steps) => steps.signOut(session()));
    } catch (err) {
      if (sessionEnded(err)) return;
      this.deps.log?.warn('userbots.sign_in.not_signed_out', { accountId: account.id, reason: messageOf(err) });
    }
  }
}

const labelTaken = (label: string, cause?: unknown): UserbotsError => new UserbotsError('userbots.label.taken', `Another account has the label "${label}".`, { cause });

const MESSAGES: Readonly<Record<LoginError['code'], string>> = {
  code_invalid: 'The code is wrong. Check the newest message of Telegram.',
  code_expired: 'The code expired. Start again to get a new one.',
  password_invalid: 'The password is wrong.',
  flood_wait: 'Telegram asks for a wait before the next sign-in.',
  sign_up_required: 'Telegram has no account for this phone number.',
  telegram_error: 'Telegram refused the sign-in or gave no answer.',
};
