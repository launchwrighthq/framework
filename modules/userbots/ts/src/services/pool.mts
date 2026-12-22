// `Userbots`: one call on one account of the pool, and the username lookup.
import { TelegramCallError, type TelegramObject } from '@launchwrighthq/telegram/mtproto';
import { AccountStore, type Lease } from './account-store.mts';
import { callOn } from './call.mts';
import { type CallKind, type CallNeed, chooseAccount, dayOf, hasRoom, readyFor } from './day.mts';
import type { UserbotsDeps } from './deps.mts';
import { accountFault, unusableName, UserbotsError } from './errors.mts';
import { RESOLVE_USERNAME, unknownPeer, type UserbotLink } from './link.mts';
import { leaseEnd } from './meter.mts';
import { type FoundPeer, peerOf, PeerStore } from './peer-store.mts';

/** An account that breaks hands the call to the next one, this many accounts in all. */
export const ACCOUNTS_PER_RUN = 3;

/** 4 to 32 letters, digits and `_`, a letter first. */
const USERNAME = /^[a-z][a-z0-9_]{3,31}$/;
const NO_SUCH_NAME: ReadonlySet<string> = new Set(['USERNAME_NOT_OCCUPIED', 'USERNAME_INVALID']);

export interface RunRequest {
  /** `lookup` for a run that resolves one username first. `call` for any other read. */
  kind: CallKind;
  /** The id of a peer that the run reads, as `lookup` gave it. The run gets an account that knows it. */
  target?: string;
}

export type LookupResult = { exists: false } | ({ exists: true } & FoundPeer);

export interface Room {
  lookups: number;
  calls: number;
}

interface Attempt extends RunRequest {
  /** Take only an account that resolved the target. */
  holdersOnly?: boolean;
  /** The username that makes the target known to another account. */
  username?: string | undefined;
}

/** The accounts that failed in one run or one lookup. */
interface Tries {
  /** The accounts that broke. `ACCOUNTS_PER_RUN` of them end the run. */
  broken: string[];
  /** The accounts that could not connect at all. They cost no request, so they do not count. */
  unusable: string[];
  last?: unknown;
}

const noTries = (): Tries => ({ broken: [], unusable: [] });

/**
 * The pool of accounts. A run holds one account under a database lease, so two servers never use one
 * account at once. A run takes no transaction of the caller: a rollback would forget calls that
 * Telegram counted.
 */
export class Userbots {
  constructor(private readonly deps: UserbotsDeps) {}

  /**
   * Runs `fn` on one account and counts one call. `fn` may run again on another account when the
   * first one breaks, so it must only read. It tries at most 3 accounts. Throws
   * `userbots.no_capacity` with `readyAt` when no account can take the call, and
   * `userbots.peer.unknown` for a target that no account resolved. An error that says nothing about
   * the account, such as a private channel, goes up as it is.
   */
  async run<T>(request: RunRequest, fn: (link: UserbotLink) => Promise<T>): Promise<T> {
    if (request.target === undefined) return this.attempt(request, fn);
    const username = await new PeerStore(this.deps.db()).usernameOf(request.target);
    return this.attempt({ ...request, username, holdersOnly: username === undefined }, fn);
  }

  /** What a username is. A free or an invalid name gives `{ exists: false }`. */
  async lookup(username: string): Promise<LookupResult> {
    const name = username.trim().replace(/^@/, '').toLowerCase();
    if (!USERNAME.test(name)) return { exists: false };
    const tries = noTries();
    const known = await this.readKnown(name, tries);
    if (known !== undefined) return { exists: true, ...known };
    return this.attempt(
      { kind: 'lookup' },
      async (link) => {
        const found = await resolve(link, name);
        return found === undefined ? { exists: false } : { exists: true, ...found };
      },
      tries,
    );
  }

  /** The lookups and the calls left today, over the active accounts that are not at rest. */
  async room(): Promise<Room> {
    const { clock, settings } = this.deps;
    const now = clock.date();
    const sum: Room = { lookups: 0, calls: 0 };
    for (const account of await this.store.active(this.apps)) {
      if (account.restUntil !== null && account.restUntil > now) continue;
      const day = dayOf(account, now, settings);
      sum.lookups += day.lookup.left;
      sum.calls += day.call.left;
    }
    return sum;
  }

  private get apps(): string[] {
    return Object.keys(this.deps.settings.apps);
  }

  private get store(): AccountStore {
    return new AccountStore(this.deps.db());
  }

  /**
   * Reads a name that an account resolved before through its peer, which spends a call and no
   * lookup. Undefined when no such account is free, or when the peer has another name now.
   */
  private async readKnown(name: string, tries: Tries): Promise<FoundPeer | undefined> {
    const known = await new PeerStore(this.deps.db()).byUsername(name);
    if (known === undefined) return undefined;
    try {
      return await this.attempt({ kind: 'call', target: known.peerId, holdersOnly: true }, (link) => readPeer(link, known.peerId, name), tries);
    } catch (err) {
      if (err instanceof TelegramCallError || (err instanceof UserbotsError && err.code === 'userbots.no_capacity')) return undefined;
      throw err;
    }
  }

  private async attempt<T>(request: Attempt, fn: (link: UserbotLink) => Promise<T>, tries: Tries = noTries()): Promise<T> {
    const tried = [...tries.broken, ...tries.unusable];
    while (tries.broken.length < ACCOUNTS_PER_RUN) {
      const lease = await this.leaseNext(request, tried);
      if (lease === undefined) break;
      try {
        return await this.runOn(lease, request, fn);
      } catch (err) {
        const unusable = unusableName(err) !== undefined;
        if (!unusable && accountFault(err) === undefined) throw err;
        tries.last = err;
        tries[unusable ? 'unusable' : 'broken'].push(lease.row.id);
      }
    }
    throw await this.noCapacity(request, tries);
  }

  /** The lease of the best account that is not in `tried`. A lost race takes the next one. */
  private async leaseNext(request: Attempt, tried: string[]): Promise<(Lease & { holdsPeer: boolean }) | undefined> {
    const { clock, settings } = this.deps;
    const need: CallNeed = { kind: request.kind, target: request.target !== undefined };
    for (;;) {
      const now = clock.date();
      const all = await this.store.candidates(this.apps, now, { target: request.target, tried });
      const account = chooseAccount(request.holdersOnly ? all.filter((a) => a.holdsPeer) : all, need, now, settings);
      if (account === undefined) return undefined;
      tried.push(account.id);
      const lease = await this.store.lease(account.id, this.apps, now, leaseEnd(this.deps, now));
      if (lease === undefined) continue;
      // Another server may have spent the day of the account between the read and the lease.
      if (hasRoom({ ...lease.row, holdsPeer: account.holdsPeer }, need, clock.date(), settings)) return { ...lease, holdsPeer: account.holdsPeer };
      await this.store.release(lease, clock.date());
    }
  }

  private async runOn<T>(lease: Lease & { holdsPeer: boolean }, request: Attempt, fn: (link: UserbotLink) => Promise<T>): Promise<T> {
    const { target, username } = request;
    if (target === undefined || lease.holdsPeer || username === undefined) return callOn(this.deps, lease, { first: request.kind }, (link) => fn(link));
    return callOn(this.deps, lease, { first: 'lookup' }, async (link, { meter }) => {
      const found = await resolve(link, username);
      if (found?.id !== target) throw unknownPeer(target);
      await meter.pay(request.kind);
      return fn(link);
    });
  }

  private async noCapacity(request: Attempt, { last: cause, unusable }: Tries): Promise<UserbotsError> {
    const { clock, settings } = this.deps;
    const now = clock.date();
    if (request.target !== undefined && cause === undefined && !(await new PeerStore(this.deps.db()).isKnown(request.target))) return unknownPeer(request.target);
    const need: CallNeed = { kind: request.kind, target: request.target !== undefined };
    const times = (await this.store.active(this.apps, request.target))
      .filter((account) => !unusable.includes(account.id) && (!request.holdersOnly || account.holdsPeer))
      .map((account) => readyFor(account, need, now, settings).getTime());
    const next = times.length === 0 ? null : new Date(Math.min(...times));
    const when = next === null ? 'No active account can connect.' : `The next account is ready at ${next.toISOString()}.`;
    return new UserbotsError('userbots.no_capacity', `No account can take a ${request.kind} now. ${when}`, { cause, readyAt: next, telegram: faultName(cause) });
  }
}

const faultName = (err: unknown): string | null => {
  const fault = accountFault(err);
  return fault === undefined || fault.kind === 'no_answer' ? null : fault.name;
};

const publicPeer = ({ kind, id, username, title }: FoundPeer): FoundPeer => ({ kind, id, username, title });

/** The peer that the account resolved as `name`. Undefined when it has another name now. */
async function readPeer(link: UserbotLink, peerId: string, name: string): Promise<FoundPeer | undefined> {
  const input = await link.input(peerId, 'entity');
  const entities =
    input.className === 'InputUser'
      ? await link.invoke<TelegramObject[]>('users.GetUsers', { id: [input] })
      : ((await link.invoke('channels.GetFullChannel', { channel: input }))['chats'] as TelegramObject[]);
  const found = entities.map((entity) => peerOf(entity, name)).find((peer) => peer?.id === peerId);
  return found?.username?.toLowerCase() === name ? publicPeer(found) : undefined;
}

/** Resolves a username. The link stores its peer. Undefined for a name that nobody has. */
async function resolve(link: UserbotLink, username: string): Promise<FoundPeer | undefined> {
  let answer: TelegramObject;
  try {
    answer = await link.invoke(RESOLVE_USERNAME, { username });
  } catch (err) {
    if (err instanceof TelegramCallError && NO_SUCH_NAME.has(err.telegram ?? '')) return undefined;
    throw err;
  }
  const peer = answer['peer'] as TelegramObject | undefined;
  const id = String(peer?.['userId'] ?? peer?.['channelId'] ?? '');
  const entities = [answer['users'], answer['chats']].flatMap((list) => (Array.isArray(list) ? (list as TelegramObject[]) : []));
  const found = entities.map((entity) => peerOf(entity, username)).find((p) => p?.id === id);
  if (found === undefined) return undefined;
  return publicPeer(found);
}
