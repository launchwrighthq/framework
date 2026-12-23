// Users and identities. A project extends `UserRepository` and rebinds `USERS`.
import { and, desc, eq, inArray, ne, type SQL, sql } from 'drizzle-orm';
import { type Db, isSqlState, paged, type PageQuery, scopedQuery, searchWhere, SQLSTATE, tenantScope, type UserSearchHook, type UserSearchHooks, withTx, type WriteOptions } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { VerifiedIdentity } from '../drivers/method/contract.mts';
import { identities, users } from '../schema/index.mts';
import { normalEmail } from './crypto.mts';
import { authError } from './errors.mts';
import { holdsOne } from './provider-rule.mts';

export type User = typeof users.$inferSelect;
export type Identity = typeof identities.$inferSelect;

/** What `resolve` did. */
export type Resolution = 'found' | 'merged' | 'created';

export interface ResolveOptions {
  /** A verified email of a new identity joins the user with that email. */
  mergeVerifiedEmail: boolean;
  /** False: an unknown person gives 403 `auth.signup.closed`. */
  signUp: boolean;
  /** Runs in the transaction that writes a new user, after its identity. A failure rolls the user back. */
  created?: (tx: Db, user: User) => Promise<void>;
}

/** The query of `UserRepository.page`: a page from 1, and `pageSize` from 1 to 200. */
export interface UserPageQuery extends Partial<PageQuery> {
  /** A search term: a whole user id or Telegram user id, or a part of the email or the display name. A leading `@` is dropped. */
  q?: string;
  /** More conditions on `auth.users` that every row meets, for example the named list filters. */
  where?: readonly SQL[];
  /** More users that the search term finds, as conditions on `auth.users`. */
  matches?: (term: string) => readonly SQL[];
}

/** The text of a Telegram user id. */
const TELEGRAM_ID = /^[1-9][0-9]{0,19}$/;

const IDENTITY_TAKEN = 'auth.identity.taken';

function providerHeld(provider: string): HttpError {
  return authError(409, 'auth.identity.provider', `The account has another ${provider} identity already`);
}

function identityTaken(cause?: unknown): HttpError {
  return authError(409, IDENTITY_TAKEN, 'Another account has this identity', cause === undefined ? undefined : { cause });
}

/** The users of one database. Each call names its tenant, and each query filters on it. */
export class UserRepository {
  constructor(
    protected readonly db: Db,
    protected readonly clock: Clock = systemClock,
    /** `auth.identities.onePerProvider`: a user holds at most one identity of each provider. */
    protected readonly onePerProvider = true,
    /** `auth.identities.many`: the providers that `onePerProvider` leaves out. */
    protected readonly many: readonly string[] = [],
  ) {}

  find(tenantId: string, id: string): Promise<User | undefined> {
    return scopedQuery(this.db, users, tenantScope(tenantId)).first(eq(users.id, id));
  }

  /**
   * The user that `id` is now: a `merged` tombstone leads to the user that the merge kept,
   * so a late webhook for a folded user finds the keeper. Undefined for an unknown id.
   */
  async canonical(tenantId: string, id: string): Promise<User | undefined> {
    let user = await this.find(tenantId, id);
    for (let hop = 0; hop < 16 && user?.status === 'merged' && user.mergedIntoId !== null; hop += 1) {
      user = await this.find(tenantId, user.mergedIntoId);
    }
    if (user?.status === 'merged') throw authError(500, 'auth.user.merge-chain', `The merge chain of user ${id} does not end`);
    return user;
  }

  /** Sets the IANA time zone of a user, or clears it with null. */
  async setTimezone(tenantId: string, id: string, timezone: string | null, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).setTimezone(tenantId, id, timezone);
    await scopedQuery(this.db, users, tenantScope(tenantId)).update({ timezone }, eq(users.id, id));
  }

  /**
   * Removes the identities of `provider` from a user, or only the one with `opts.id`. The last sign-in identity stays: 409
   * `auth.identity.last`. An unknown provider gives 404 `auth.identity.unknown`. Gives the row.
   */
  async unlink(tenantId: string, userId: string, provider: string, opts: WriteOptions & { id?: string | undefined } = {}): Promise<Identity> {
    if (opts.tx) return withTx(this, opts.tx).unlink(tenantId, userId, provider, { id: opts.id });
    const held = await this.identitiesOf(tenantId, userId);
    const gone = held.filter((i) => i.provider === provider && (opts.id === undefined || i.id === opts.id));
    if (gone.length === 0) throw authError(404, 'auth.identity.unknown', `The account has no ${provider} identity`);
    if (held.length === gone.length) throw authError(409, 'auth.identity.last', 'The last sign-in method of an account cannot be removed');
    await scopedQuery(this.db, identities, tenantScope(tenantId)).delete(and(eq(identities.userId, userId), inArray(identities.id, gone.map((i) => i.id))));
    return gone[0] as Identity;
  }

  /** One identity of a tenant by id, or undefined. */
  async identity(tenantId: string, id: string): Promise<Identity | undefined> {
    return scopedQuery(this.db, identities, tenantScope(tenantId)).first(eq(identities.id, id));
  }

  /** The identity of `(provider, subject)`, or undefined. */
  async identityOf(tenantId: string, provider: string, subject: string): Promise<Identity | undefined> {
    return scopedQuery(this.db, identities, tenantScope(tenantId)).first(and(eq(identities.provider, provider), eq(identities.subject, subject)));
  }

  findByEmail(tenantId: string, email: string): Promise<User | undefined> {
    return scopedQuery(this.db, users, tenantScope(tenantId)).first(eq(users.email, normalEmail(email)));
  }

  async create(tenantId: string, input: { email?: string | null; displayName?: string; locale?: string }, opts: WriteOptions = {}): Promise<User> {
    if (opts.tx) return withTx(this, opts.tx).create(tenantId, input);
    const [row] = await scopedQuery(this.db, users, tenantScope(tenantId)).insert({
      email: input.email == null ? null : normalEmail(input.email),
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.locale !== undefined ? { locale: input.locale } : {}),
    });
    return row as User;
  }

  /** Sets `active` or `blocked`. A `merged` tombstone comes only from `AccountMerger`. */
  async setStatus(tenantId: string, id: string, status: 'active' | 'blocked', opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).setStatus(tenantId, id, status);
    await scopedQuery(this.db, users, tenantScope(tenantId)).update({ status }, eq(users.id, id));
  }

  /**
   * A page of the users of a tenant, newest first, with the count of every match. `q` matches a
   * whole user id or Telegram user id, or a part of the email or the display name (no case).
   */
  async page(tenantId: string, query: UserPageQuery): Promise<{ rows: User[]; total: number }> {
    const scoped = scopedQuery(this.db, users, tenantScope(tenantId));
    const match = searchWhere(query.q, { id: [users.id], text: [users.email, users.displayName] }, (term) => [
      ...(TELEGRAM_ID.test(term) ? [inArray(users.id, this.telegramUsers(tenantId, term))] : []),
      ...(query.matches?.(term) ?? []),
    ]);
    const conditions = [match, ...(query.where ?? [])];
    const [rows, total] = await Promise.all([
      paged(this.db.select().from(users).where(scoped.where(...conditions)).orderBy(desc(users.createdAt), desc(users.id)), query),
      scoped.count(...conditions),
    ]);
    return { rows, total };
  }

  /** The ids of the users of a tenant with the Telegram identity `subject`, as a subquery. */
  private telegramUsers(tenantId: string, subject: string) {
    return this.db
      .select({ id: identities.userId })
      .from(identities)
      .where(and(eq(identities.tenantId, tenantId), eq(identities.provider, 'telegram'), eq(identities.subject, subject)));
  }

  identitiesOf(tenantId: string, userId: string): Promise<Identity[]> {
    return scopedQuery(this.db, identities, tenantScope(tenantId)).select(eq(identities.userId, userId));
  }

  /** Throws the 409 that `link` gives for this identity now, and writes nothing. A caller checks with it before it spends a one-time link. */
  async assertLinkable(tenantId: string, userId: string, identity: Pick<VerifiedIdentity, 'provider' | 'subject'>): Promise<void> {
    await this.assertOnePerProvider(tenantId, userId, identity);
    const held = await this.identityOf(tenantId, identity.provider, identity.subject);
    if (held !== undefined && held.userId !== userId) throw identityTaken();
  }

  /**
   * With `onePerProvider`, 409 `auth.identity.provider` when the user holds an identity of the
   * provider. A link start checks with it, before a code or a token goes out.
   */
  async assertProviderFree(tenantId: string, userId: string, provider: string): Promise<void> {
    if (!this.holdsOne(provider)) return;
    const held = await scopedQuery(this.db, identities, tenantScope(tenantId)).first(and(eq(identities.userId, userId), eq(identities.provider, provider)));
    if (held !== undefined) throw providerHeld(provider);
  }

  private holdsOne(provider: string): boolean {
    return holdsOne({ onePerProvider: this.onePerProvider, many: this.many }, provider);
  }

  /** With `onePerProvider`, 409 `auth.identity.provider` when the user holds another identity of the provider. */
  private async assertOnePerProvider(tenantId: string, userId: string, identity: Pick<VerifiedIdentity, 'provider' | 'subject'>): Promise<void> {
    if (!this.holdsOne(identity.provider)) return;
    const other = await scopedQuery(this.db, identities, tenantScope(tenantId)).first(
      and(eq(identities.userId, userId), eq(identities.provider, identity.provider), ne(identities.subject, identity.subject)),
    );
    if (other !== undefined) throw providerHeld(identity.provider);
  }

  /**
   * Adds the identity `(provider, subject)` to a user, or replaces its secret. An identity of
   * another user stays there: 409 `auth.identity.taken`. `secret` is for `password` only.
   */
  async link(tenantId: string, userId: string, identity: VerifiedIdentity, secret?: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).link(tenantId, userId, identity, secret);
    await this.assertOnePerProvider(tenantId, userId, identity);
    const written = await this.db
      .insert(identities)
      .values({
        tenantId,
        userId,
        provider: identity.provider,
        subject: identity.subject,
        email: identity.email === undefined ? null : normalEmail(identity.email),
        emailVerified: identity.emailVerified === true,
        secret: secret ?? null,
      })
      .onConflictDoUpdate({
        target: [identities.tenantId, identities.provider, identities.subject],
        set: { userId, ...(secret !== undefined ? { secret } : {}) },
        setWhere: eq(identities.userId, userId),
      })
      .returning({ id: identities.id });
    if (written.length === 0) throw identityTaken();
  }

  /**
   * Finds or creates the user of a checked identity:
   * 1. The identity row exists: its user.
   * 2. The email is verified, `mergeVerifiedEmail` is on, and a user has that email: that user
   *    gets the identity (an account merge).
   * 3. Otherwise a new user with the identity. A verified email that another user holds gives
   *    409 `auth.email.taken` when merge is off.
   * The identity's `last_used_at` is set each time. `opts.created` runs in the transaction of case 3.
   * When a parallel request takes the identity or the email first, the steps run once more and find
   * its user.
   */
  async resolve(tenantId: string, identity: VerifiedIdentity, opts: ResolveOptions & WriteOptions): Promise<{ user: User; how: Resolution }> {
    if (opts.tx) return withTx(this, opts.tx).resolve(tenantId, identity, { ...opts, tx: undefined });
    try {
      return await this.resolveOnce(tenantId, identity, opts);
    } catch (err) {
      if (!(err instanceof HttpError) || err.code !== IDENTITY_TAKEN) throw err;
      return this.resolveOnce(tenantId, identity, opts);
    }
  }

  private async resolveOnce(tenantId: string, identity: VerifiedIdentity, opts: ResolveOptions): Promise<{ user: User; how: Resolution }> {
    const scope = tenantScope(tenantId);
    const key = and(eq(identities.provider, identity.provider), eq(identities.subject, identity.subject));
    const found = await scopedQuery(this.db, identities, scope).update({ lastUsedAt: this.clock.date() }, key);
    const existing = found[0];
    if (existing !== undefined) {
      const user = await this.canonical(tenantId, existing.userId);
      if (user === undefined) throw authError(401, 'auth.user.missing', 'The user of this identity does not exist');
      return { user, how: 'found' };
    }
    const email = identity.emailVerified === true && identity.email !== undefined ? normalEmail(identity.email) : undefined;
    const holder = email === undefined ? undefined : await this.findByEmail(tenantId, email);
    if (holder !== undefined) {
      if (!opts.mergeVerifiedEmail) throw authError(409, 'auth.email.taken', 'Another account has this email. Sign in with that account first');
      await this.link(tenantId, holder.id, identity);
      return { user: holder, how: 'merged' };
    }
    if (!opts.signUp) throw authError(403, 'auth.signup.closed', 'Sign-up is closed');
    const user = await this.db.transaction(async (tx) => {
      const repo = new UserRepository(tx, this.clock, this.onePerProvider, this.many);
      const created = await repo
        .create(tenantId, {
          email: email ?? null,
          ...(identity.displayName !== undefined ? { displayName: identity.displayName } : {}),
          ...(identity.locale !== undefined ? { locale: identity.locale } : {}),
        })
        .catch((err: unknown) => {
          throw isSqlState(err, SQLSTATE.uniqueViolation) ? identityTaken(err) : err;
        });
      await repo.link(tenantId, created.id, identity);
      await opts.created?.(tx, created);
      return created;
    });
    return { user, how: 'created' };
  }
}

/** The tenant of one read of the users list. */
export interface UserListScope {
  tenantId: string;
}

/**
 * A named filter of the console users list (`GET /v1/console/users?<name>=<value>`). Another
 * module registers it, for example a `reach` filter of `audience` that keeps the users a channel
 * reaches.
 */
export interface UserListFilter {
  /** The query key. Not `q`, `page`, `pageSize`, `sort` or `cursor`. */
  name: string;
  /** The values it takes. Another value gives 400 `auth.user-filter.value`. Absent: any text of 1 to 200 characters. */
  values?: readonly string[];
  /** The condition on `auth.users` for one value: a SQL condition, or `inArray(users.id, <subquery of user ids>)`. */
  where(value: string, scope: UserListScope): SQL;
  /** More users that a search term finds, as a condition on `auth.users`, for example a Telegram handle of another module. */
  search?(term: string, scope: UserListScope): SQL;
}

const LIST_KEYS: ReadonlySet<string> = new Set(['q', 'page', 'pageSize', 'sort', 'cursor']);

/**
 * The named filters and the search hooks of the users list. A module registers them in `register()`
 * or `boot()`. A search hook (`UserSearchHook` of `db`) adds the users that a module finds in its
 * own data, for example the Telegram handle of `telegram`.
 */
export class UserListFilters implements UserSearchHooks {
  private readonly byName = new Map<string, UserListFilter>();
  private readonly searches = new Map<string, UserSearchHook>();

  /** Adds a filter. A taken name or a list key throws `auth.user-filter.duplicate`. */
  register(filter: UserListFilter): this {
    if (LIST_KEYS.has(filter.name) || this.byName.has(filter.name)) {
      throw new LaunchwrightError('auth.user-filter.duplicate', `The users list has a key "${filter.name}" already. Give the filter another name.`, { context: { name: filter.name } });
    }
    this.byName.set(filter.name, filter);
    return this;
  }

  /** Adds the search hook of a module. A second hook of one module throws `auth.user-search.duplicate`. */
  addSearch(hook: UserSearchHook): this {
    if (this.searches.has(hook.module)) {
      throw new LaunchwrightError('auth.user-search.duplicate', `Module "${hook.module}" has a users search hook already. A module adds one hook.`, { context: { module: hook.module } });
    }
    this.searches.set(hook.module, hook);
    return this;
  }

  all(): UserListFilter[] {
    return [...this.byName.values()];
  }

  /**
   * The `where` and `matches` of `UserPageQuery` for the query keys of one read. A key that names
   * no filter is left out. A value outside the `values` of its filter gives 400.
   */
  queryOf(input: Readonly<Record<string, unknown>>, scope: UserListScope): Pick<UserPageQuery, 'where' | 'matches'> {
    const where: SQL[] = [];
    for (const filter of this.byName.values()) {
      const value = input[filter.name];
      if (value === undefined || value === '') continue;
      if (typeof value !== 'string' || value.length > 200 || (filter.values !== undefined && !filter.values.includes(value))) {
        throw authError(400, 'auth.user-filter.value', `The users list filter "${filter.name}" does not take this value`);
      }
      where.push(filter.where(value, scope));
    }
    const searchers = this.all().filter((f) => f.search !== undefined);
    const hooks = [...this.searches.values()];
    const userId = sql`${users.id}`;
    return {
      where,
      matches: (term) => [
        ...searchers.map((f) => (f.search as NonNullable<UserListFilter['search']>)(term, scope)),
        ...hooks.map((h) => h.match(term, scope, userId)),
      ],
    };
  }
}
