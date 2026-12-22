// Test helpers of @launchwrighthq/userbots, exported as "@launchwrighthq/userbots/testing": a fake
// Telegram with accounts, public peers and scripted failures. It opens no connection.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { TelegramCallError, type TelegramLink, type TelegramObject } from '@launchwrighthq/telegram/mtproto';
import type { PeerKind } from '../schema.mts';
import type { UserbotsTransport } from '../services/deps.mts';

export interface FakeAccount {
  /** With the calling code. Only the digits count. */
  phone: string;
  /** The Telegram user id. */
  id: string;
  username?: string;
  firstName?: string;
  /** The code that Telegram sends. Default `12345`. */
  code?: string;
  password?: string;
  hint?: string;
}

export interface FakePeer {
  id: string;
  kind: PeerKind;
  username: string;
  title: string;
  /** The texts of its messages, oldest first. */
  messages?: readonly string[];
}

export interface FakeUserbotCall {
  /** A request class, or `connect`. */
  method: string;
  params: Record<string, unknown>;
  /** The Telegram user id of the session, or null before the sign-in. */
  userId: string | null;
  /** The proxy URL of the connection. */
  proxy: string | undefined;
}

interface Failure {
  method: string;
  name: string | null;
  seconds: number | undefined;
  userId: string | undefined;
  left: number;
}

/** What one session knows: its account, or the phone number of an open sign-in. */
interface Session {
  userId: string | null;
  phone: string;
}

// Not `telegramRefusal` of telegram/testing: that entry loads the test database, and an app can bind this fake.
const refusal = (telegram: string | null, seconds?: number): TelegramCallError =>
  new TelegramCallError('telegram.mtproto.call', `The fake Telegram failed with ${telegram ?? 'no answer'}`, { telegram, seconds: seconds ?? null });

const digits = (phone: string): string => phone.replace(/\D/g, '');

const noAnswer = (method: string): LaunchwrightError => new LaunchwrightError('userbots.fake.method', `The fake Telegram has no answer for ${method}.`);

/**
 * A Telegram in memory. Bind `transport` to `USERBOTS_TRANSPORT`. A session names its account, so a
 * session of `sessionOf` works on a new instance too. An access hash works for its own account only,
 * and two open connections of one account count in `overlaps`.
 */
export class FakeUserbotTelegram {
  readonly calls: FakeUserbotCall[] = [];
  /** How often an account had two open connections at once. */
  overlaps = 0;
  /** The sessions that `auth.LogOut` ended, in order. */
  readonly signedOut: string[] = [];
  private readonly open = new Map<string, number>();
  private readonly failures: Failure[] = [];
  private revision = 0;

  constructor(
    readonly accounts: readonly FakeAccount[] = [],
    readonly peers: readonly FakePeer[] = [],
  ) {}

  readonly transport: UserbotsTransport = {
    connect: async (_app, session, opts) => this.connect(session, opts?.proxy),
    passwordProof: async (_answer, password) => ({ className: 'InputCheckPasswordSRP', srpId: 1n, A: new Uint8Array(), M1: new TextEncoder().encode(password) }),
  };

  /** The session of an account that is signed in. Each one is another string, as Telegram renews it. */
  sessionOf(userId: string): string {
    this.revision += 1;
    return `fake:${userId}:${this.revision}`;
  }

  /**
   * The next `times` requests of `method` (or `connect`) fail with the error name of Telegram. Null
   * gives no answer. `userId` fails one account only.
   */
  fail(method: string, name: string | null, opts: { seconds?: number; userId?: string; times?: number } = {}): void {
    this.failures.push({ method, name, seconds: opts.seconds, userId: opts.userId, left: opts.times ?? 1 });
  }

  private record(call: FakeUserbotCall): void {
    this.calls.push(call);
    const failure = this.failures.find((f) => f.left > 0 && f.method === call.method && (f.userId === undefined || f.userId === call.userId));
    if (failure === undefined) return;
    failure.left -= 1;
    throw refusal(failure.name, failure.seconds);
  }

  private connect(session: string, proxy: string | undefined): TelegramLink {
    const state: Session = { userId: /^fake:(\d+):/.exec(session)?.[1] ?? null, phone: /^fake-new:(\d+)$/.exec(session)?.[1] ?? '' };
    this.record({ method: 'connect', params: {}, userId: state.userId, proxy });
    const close = this.opened(state.userId);
    let closed = false;
    return {
      invoke: async <T,>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
        if (closed) throw new LaunchwrightError('userbots.fake.closed', `The fake link is closed: ${method} cannot run.`);
        this.record({ method, params, userId: state.userId, proxy });
        return (method.startsWith('auth.') || method === 'account.GetPassword' ? this.signIn(method, params, state, session) : this.read(method, params, state.userId)) as T;
      },
      save: () => (state.userId === null ? `fake-new:${state.phone}` : this.sessionOf(state.userId)),
      close: async () => {
        if (!closed) close();
        closed = true;
      },
    };
  }

  private opened(userId: string | null): () => void {
    if (userId === null) return () => undefined;
    const live = (this.open.get(userId) ?? 0) + 1;
    this.open.set(userId, live);
    if (live > 1) this.overlaps += 1;
    return () => void this.open.set(userId, (this.open.get(userId) ?? 1) - 1);
  }

  private signIn(method: string, params: Record<string, unknown>, state: Session, session: string): TelegramObject {
    if (method === 'auth.SendCode') {
      state.phone = String(params['phoneNumber']);
      return { className: 'auth.SentCode', type: { className: 'auth.SentCodeTypeApp' }, phoneCodeHash: `hash-${state.phone}` };
    }
    if (method === 'auth.LogOut') {
      this.signedOut.push(session);
      return { className: 'auth.LoggedOut' };
    }
    const account = this.accounts.find((a) => digits(a.phone) === state.phone);
    if (account === undefined) throw refusal('PHONE_NUMBER_UNOCCUPIED');
    const done = (): TelegramObject => {
      state.userId = account.id;
      return { className: 'auth.Authorization', user: self(account) };
    };
    switch (method) {
      case 'auth.SignIn':
        if (params['phoneCodeHash'] !== `hash-${state.phone}` || params['phoneCode'] !== (account.code ?? '12345')) throw refusal('PHONE_CODE_INVALID');
        if (account.password !== undefined) throw refusal('SESSION_PASSWORD_NEEDED');
        return done();
      case 'account.GetPassword':
        return { className: 'account.Password', hasPassword: account.password !== undefined, ...(account.hint === undefined ? {} : { hint: account.hint }) };
      case 'auth.CheckPassword': {
        const { M1 } = params['password'] as { M1: Uint8Array };
        if (new TextDecoder().decode(M1) !== account.password) throw refusal('PASSWORD_HASH_INVALID');
        return done();
      }
      default:
        throw noAnswer(method);
    }
  }

  private read(method: string, params: Record<string, unknown>, userId: string | null): TelegramObject | TelegramObject[] {
    const account = this.accounts.find((a) => a.id === userId);
    if (account === undefined) throw refusal('AUTH_KEY_UNREGISTERED');
    const entity = (input: unknown): TelegramObject => entityOf(this.peerOf(input as TelegramObject, account.id), account.id);
    switch (method) {
      case 'users.GetUsers':
        return (params['id'] as TelegramObject[]).map((input) => (input.className === 'InputUserSelf' ? self(account) : entity(input)));
      case 'contacts.ResolveUsername':
        return this.resolve(String(params['username']), account.id);
      case 'channels.GetFullChannel':
        return { className: 'messages.ChatFull', chats: [entity(params['channel'])], users: [] };
      case 'messages.GetHistory':
        return history(this.peerOf(params['peer'] as TelegramObject, account.id), params);
      default:
        throw noAnswer(method);
    }
  }

  private peerOf(input: TelegramObject, userId: string): FakePeer {
    const id = String(input['userId'] ?? input['channelId']);
    const peer = this.peers.find((p) => p.id === id);
    if (peer === undefined || input['accessHash'] !== hashOf(peer, userId)) throw refusal('PEER_ID_INVALID');
    return peer;
  }

  private resolve(username: string, userId: string): TelegramObject {
    const peer = this.peers.find((p) => p.username.toLowerCase() === username.toLowerCase());
    if (peer === undefined) throw refusal('USERNAME_NOT_OCCUPIED');
    const entity = entityOf(peer, userId);
    const user = entity.className === 'User';
    return {
      className: 'contacts.ResolvedPeer',
      peer: user ? { className: 'PeerUser', userId: BigInt(peer.id) } : { className: 'PeerChannel', channelId: BigInt(peer.id) },
      users: user ? [entity] : [],
      chats: user ? [] : [entity],
    };
  }
}

const self = (account: FakeAccount): TelegramObject => ({ className: 'User', id: BigInt(account.id), username: account.username, firstName: account.firstName ?? 'Fake' });

const hashOf = (peer: FakePeer, userId: string): bigint => BigInt(peer.id) * 1_000_000_000n + (BigInt(userId) % 1_000_000_000n);

function entityOf(peer: FakePeer, userId: string): TelegramObject {
  const base = { id: BigInt(peer.id), username: peer.username, accessHash: hashOf(peer, userId) };
  if (peer.kind === 'user' || peer.kind === 'bot') return { className: 'User', ...base, firstName: peer.title, bot: peer.kind === 'bot' };
  return { className: 'Channel', ...base, title: peer.title, megagroup: peer.kind === 'group' };
}

function history(peer: FakePeer, params: Record<string, unknown>): TelegramObject {
  const before = Number(params['offsetId'] ?? 0);
  const messages = (peer.messages ?? [])
    .map((message, i) => ({ className: 'Message', id: i + 1, message }))
    .filter((m) => before === 0 || m.id < before)
    .reverse()
    .slice(0, Number(params['limit'] ?? 50));
  return { className: 'messages.ChannelMessages', messages };
}
