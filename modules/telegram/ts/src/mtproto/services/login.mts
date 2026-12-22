// The sign-in of a user account by phone. Each step opens its own connection from the session of the
// step before, so two steps can run on two servers. No step keeps a phone, a code or a password.
import { LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import type { TelegramApp } from './apps.mts';
import { fromGram, GRAMJS_PACKAGE, type GramJsLibrary, loadGramJs, type TelegramObject, toGram, UPSTREAM_PACKAGE } from './gramjs.mts';
import { allowOnly, type ConnectLink, connectLink, type LinkOptions, meOf, TelegramCallError, type TelegramFailure, type TelegramLink, type TelegramMe } from './link.mts';

/** The request classes that a sign-in may send. */
export const LOGIN_METHODS: readonly string[] = ['auth.SendCode', 'auth.SignIn', 'account.GetPassword', 'auth.CheckPassword', 'auth.LogOut', 'users.GetUsers'];

export type LoginErrorCode = 'code_invalid' | 'code_expired' | 'password_invalid' | 'flood_wait' | 'sign_up_required' | 'telegram_error';

/** A sign-in step that failed. The message holds no phone, code, password or session. */
export class LoginError extends LaunchwrightError {
  declare readonly code: LoginErrorCode;
  /** The error name of Telegram, or null when Telegram gave no answer. */
  readonly telegram: string | null;
  /** The wait of `flood_wait`, in seconds. */
  readonly seconds: number | null;

  constructor(code: LoginErrorCode, message: string, { telegram = null, seconds = null, cause }: TelegramFailure = {}) {
    super(code, message, { ...(cause === undefined ? {} : { cause }), context: { telegram, seconds } });
    this.telegram = telegram;
    this.seconds = seconds;
  }
}

/** An account that is signed in. Store `session` sealed: it gives full access to the account. */
export interface LoginDone {
  done: true;
  session: string;
  me: TelegramMe;
}

/** The account has a password. Give `session` to the `password` step. */
export interface LoginNeedsPassword {
  done: false;
  session: string;
  /** The hint that the owner wrote, or null. */
  hint: string | null;
}

export interface LoginSteps {
  /** Telegram sends a code to the account. */
  start(phone: string): Promise<{ session: string; codeHash: string }>;
  code(input: { session: string; phone: string; codeHash: string; code: string }): Promise<LoginDone | LoginNeedsPassword>;
  password(input: { session: string; password: string }): Promise<LoginDone>;
  /** Signs the session out of Telegram. */
  signOut(session: string): Promise<void>;
}

/** The proof of a password for an `account.Password` answer: an `InputCheckPasswordSRP`. */
export type PasswordProof = (answer: TelegramObject, password: string) => Promise<TelegramObject>;

export interface LoginOptions extends LinkOptions {
  /** Opens the connection of each step. Default: `connectLink`. */
  connect?: ConnectLink;
  /** Default: the proof of GramJS. */
  passwordProof?: PasswordProof;
}

const CODE_OF: Readonly<Record<string, LoginErrorCode>> = {
  PHONE_CODE_INVALID: 'code_invalid',
  PHONE_CODE_EMPTY: 'code_invalid',
  PHONE_CODE_EXPIRED: 'code_expired',
  PASSWORD_HASH_INVALID: 'password_invalid',
  FLOOD_WAIT: 'flood_wait',
  PHONE_NUMBER_UNOCCUPIED: 'sign_up_required',
};

function toLoginError(err: unknown): LoginError {
  if (err instanceof LoginError) return err;
  const { telegram, seconds } = err instanceof TelegramCallError ? err : { telegram: null, seconds: null };
  const code = (telegram === null ? undefined : CODE_OF[telegram]) ?? 'telegram_error';
  return new LoginError(code, `The Telegram sign-in failed: ${messageOf(err)}`, { telegram, seconds, cause: err });
}

const digits = (phone: string): string => phone.replace(/\D/g, '');

function signedIn(link: TelegramLink, answer: TelegramObject): LoginDone {
  const me = answer.className === 'auth.Authorization' ? meOf(answer['user']) : undefined;
  if (me === undefined) throw new LoginError('sign_up_required', 'Telegram has no account for this phone number.', { telegram: 'SIGN_UP_REQUIRED' });
  return { done: true, session: link.save(), me };
}

/** The code hash of a sent code. A code by email needs a request field that this sign-in does not send. */
function codeHashOf(sent: TelegramObject): string {
  const type = (sent['type'] as TelegramObject | undefined)?.className;
  if (sent.className !== 'auth.SentCode' || type?.includes('Email')) {
    throw new LoginError('telegram_error', 'Telegram sent no code to the app or the phone of this account.', { telegram: type ?? sent.className });
  }
  return String(sent['phoneCodeHash']);
}

/** The loggers that got the warning about the old API layer. */
const warned = new WeakSet<Logger>();

function warnOldLayer(lib: GramJsLibrary, logger: Logger | undefined): void {
  if (lib.packageName !== UPSTREAM_PACKAGE || logger === undefined || warned.has(logger)) return;
  warned.add(logger);
  logger.warn('telegram.mtproto.old_layer', { reason: `Telegram can refuse a phone sign-in from the npm package "${UPSTREAM_PACKAGE}". Add the npm package "${GRAMJS_PACKAGE}".` });
}

/** The proof that the GramJS of `load` computes. */
function gramProof(load: () => Promise<GramJsLibrary>): PasswordProof {
  return async (answer, password) => {
    const lib = await load();
    return fromGram(await lib.computeCheck(toGram(lib, answer), password)) as TelegramObject;
  };
}

/** The sign-in steps of the accounts of `app`. Each step throws `LoginError`. */
export function loginSteps(app: TelegramApp, opts: LoginOptions = {}): LoginSteps {
  const load = opts.loader ?? loadGramJs;
  const { connect = connectLink, passwordProof = gramProof(load), ...linkOptions } = opts;

  async function step<T>(session: string, run: (link: TelegramLink) => Promise<T>): Promise<T> {
    let link: TelegramLink | undefined;
    try {
      link = await connect(app, session, linkOptions);
      return await run(allowOnly(link, LOGIN_METHODS));
    } catch (err) {
      throw toLoginError(err);
    } finally {
      await link?.close();
    }
  }

  return {
    async start(phone) {
      if (opts.connect === undefined) warnOldLayer(await load(), opts.logger);
      return step('', async (link) => {
        const sent = await link.invoke('auth.SendCode', { phoneNumber: digits(phone), apiId: app.apiId, apiHash: app.apiHash, settings: { className: 'CodeSettings' } });
        return { codeHash: codeHashOf(sent), session: link.save() };
      });
    },
    code: ({ session, phone, codeHash, code }) =>
      step<LoginDone | LoginNeedsPassword>(session, async (link) => {
        try {
          return signedIn(link, await link.invoke('auth.SignIn', { phoneNumber: digits(phone), phoneCodeHash: codeHash, phoneCode: code }));
        } catch (err) {
          if (!(err instanceof TelegramCallError) || err.telegram !== 'SESSION_PASSWORD_NEEDED') throw err;
          const { hint } = await link.invoke('account.GetPassword');
          return { done: false, session: link.save(), hint: typeof hint === 'string' && hint !== '' ? hint : null };
        }
      }),
    password: ({ session, password }) =>
      step(session, async (link) => {
        const answer = await link.invoke('account.GetPassword');
        return signedIn(link, await link.invoke('auth.CheckPassword', { password: await passwordProof(answer, password) }));
      }),
    signOut: (session) =>
      step(session, async (link) => {
        await link.invoke('auth.LogOut');
      }),
  };
}
