// The fake Telegram link: scripted answers for the requests of a user account, and no connection.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type ConnectLink, type PasswordProof, TelegramCallError, type TelegramLink } from '../mtproto/index.mts';

/** One recorded request. */
export interface FakeLinkCall {
  method: string;
  params: Record<string, unknown>;
  /** The session that the link was opened with. */
  session: string;
}

/** An answer, an error to throw, or a function that gives one of them. */
export type FakeAnswer = unknown;
/** The answers by request class, such as `users.GetUsers`. A request with no answer throws `telegram.fake.link`. */
export type FakeLinkScript = Readonly<Record<string, FakeAnswer | ((params: Record<string, unknown>, session: string) => FakeAnswer)>>;

export interface FakeTelegramLink extends TelegramLink {
  readonly calls: readonly FakeLinkCall[];
  /** True after `close`. */
  readonly closed: boolean;
}

/** The refusal of Telegram with the error name `telegram`, such as `FLOOD_WAIT` with its seconds. Null means no answer. */
export function telegramRefusal(telegram: string | null, seconds?: number): TelegramCallError {
  return new TelegramCallError('telegram.mtproto.call', `The fake link failed with ${telegram ?? 'no answer'}`, { telegram, seconds: seconds ?? null });
}

/** A link that answers from `script`. `save` gives `session` with `+` behind it, as GramJS can renew a session. */
export function fakeTelegramLink(script: FakeLinkScript = {}, session = 'fake-session'): FakeTelegramLink {
  const calls: FakeLinkCall[] = [];
  let closed = false;
  return {
    calls,
    get closed() {
      return closed;
    },
    async invoke<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push({ method, params, session });
      if (closed) throw new LaunchwrightError('telegram.fake.link', `The fake link is closed: ${method} cannot run.`);
      if (!Object.hasOwn(script, method)) throw new LaunchwrightError('telegram.fake.link', `The fake link has no answer for ${method}.`, { context: { method } });
      const scripted = script[method];
      const answer: unknown = typeof scripted === 'function' ? await (scripted as (p: Record<string, unknown>, s: string) => unknown)(params, session) : scripted;
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
    save: () => `${session}+`,
    async close() {
      closed = true;
    },
  };
}

/** Fake connections. Spread it into the options of `loginSteps`, or pass `connect` alone. */
export interface FakeLinks {
  connect: ConnectLink;
  passwordProof: PasswordProof;
  /** Every link that `connect` opened, in order. */
  readonly links: readonly FakeTelegramLink[];
  /** The requests of every link, in order. */
  calls(): FakeLinkCall[];
}

/** A `connect` that opens a new fake link on each call. Its password proof holds the password as bytes. */
export function fakeLinks(script: FakeLinkScript = {}): FakeLinks {
  const links: FakeTelegramLink[] = [];
  return {
    links,
    async connect(_app, session) {
      const link = fakeTelegramLink(script, session === '' ? 'fake-session' : session);
      links.push(link);
      return link;
    },
    passwordProof: async (_answer, password) => ({ className: 'InputCheckPasswordSRP', srpId: 1n, A: new Uint8Array(), M1: new TextEncoder().encode(password) }),
    calls: () => links.flatMap((l) => [...l.calls]),
  };
}

export interface FakeSignIn {
  /** The code that Telegram sends. Default `12345`. */
  code?: string;
  /** The password of the account. Without it, the account has none. */
  password?: string;
  hint?: string;
  /** The account that signs in. */
  user?: { id?: bigint; username?: string; firstName?: string };
}

/** The script of a phone sign-in: one code, and one password when `password` is set. */
export function fakeSignIn({ code = '12345', password, hint, user = {} }: FakeSignIn = {}): FakeLinkScript {
  const me = { className: 'User', id: 7_000_001n, username: 'fake_user', firstName: 'Fake', ...user };
  const authorization = { className: 'auth.Authorization', user: me };
  return {
    'auth.SendCode': { className: 'auth.SentCode', type: { className: 'auth.SentCodeTypeApp', length: code.length }, phoneCodeHash: 'fake-code-hash' },
    'auth.SignIn': (params: Record<string, unknown>) => {
      if (params['phoneCode'] !== code) return telegramRefusal('PHONE_CODE_INVALID');
      return password === undefined ? authorization : telegramRefusal('SESSION_PASSWORD_NEEDED');
    },
    'account.GetPassword': { className: 'account.Password', hasPassword: password !== undefined, ...(hint === undefined ? {} : { hint }) },
    'auth.CheckPassword': (params: Record<string, unknown>) => {
      const proof = params['password'] as { M1?: Uint8Array } | undefined;
      return new TextDecoder().decode(proof?.M1) === password ? authorization : telegramRefusal('PASSWORD_HASH_INVALID');
    },
    'auth.LogOut': { className: 'auth.LoggedOut' },
    'users.GetUsers': [me],
  };
}
