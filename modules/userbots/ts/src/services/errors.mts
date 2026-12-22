// The errors of `userbots`, and what an error of Telegram means for the account that got it.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { LoginError, TelegramCallError } from '@launchwrighthq/telegram/mtproto';

export interface UserbotsErrorFacts {
  cause?: unknown;
  /** When the call can work: the end of a rest, a lease or a day. Null when only an operator can help. */
  readyAt?: Date | null;
  /** The error name of Telegram. Null when Telegram gave no answer. */
  telegram?: string | null;
  /** The wait that Telegram asks for. */
  seconds?: number | null;
}

/** A refusal of `userbots`. No message holds a phone number, a code, a password or a session. */
export class UserbotsError extends LaunchwrightError {
  readonly readyAt: Date | null;
  readonly telegram: string | null;
  readonly seconds: number | null;

  constructor(code: string, message: string, { cause, readyAt = null, telegram = null, seconds = null }: UserbotsErrorFacts = {}) {
    super(code, message, { ...(cause === undefined ? {} : { cause }), context: { readyAt: readyAt?.toISOString() ?? null, telegram, seconds } });
    this.readyAt = readyAt;
    this.telegram = telegram;
    this.seconds = seconds;
  }
}

/** What an error means for the account: a rest, the end of its session, its ban, or no answer of Telegram. */
export type AccountFault =
  | { kind: 'rest'; name: string; seconds: number | null }
  | { kind: 'signed_out' | 'banned'; name: string }
  | { kind: 'no_answer'; name: string };

const FLOODS: ReadonlySet<string> = new Set(['FLOOD_WAIT', 'FLOOD_PREMIUM_WAIT', 'PEER_FLOOD']);
const SIGNED_OUT: ReadonlySet<string> = new Set(['AUTH_KEY_UNREGISTERED', 'SESSION_REVOKED', 'AUTH_KEY_DUPLICATED']);
const BANNED: ReadonlySet<string> = new Set(['USER_DEACTIVATED', 'USER_DEACTIVATED_BAN']);

/**
 * True when Telegram gave no answer. A sign-in step also fails with no name of Telegram when the
 * fault is on this side, such as a password proof that cannot be computed.
 */
export function gaveNoAnswer(err: unknown): boolean {
  const source = err instanceof LoginError ? err.cause : err;
  return source instanceof TelegramCallError && source.telegram === null;
}

/** True when Telegram ended the session or the account, so nothing is left to sign out. */
export function sessionEnded(err: unknown): boolean {
  const kind = accountFault(err)?.kind;
  return kind === 'signed_out' || kind === 'banned';
}

/** Undefined for an error that says nothing about the account, such as a private channel or a bug of the caller. */
export function accountFault(err: unknown): AccountFault | undefined {
  if (!(err instanceof TelegramCallError) && !(err instanceof LoginError)) return undefined;
  const { telegram, seconds } = err;
  if (telegram === null) return gaveNoAnswer(err) ? { kind: 'no_answer', name: 'no_answer' } : undefined;
  if (FLOODS.has(telegram)) return { kind: 'rest', name: telegram, seconds };
  if (SIGNED_OUT.has(telegram)) return { kind: 'signed_out', name: telegram };
  if (BANNED.has(telegram)) return { kind: 'banned', name: telegram };
  return undefined;
}

/** The `last_error` of an account that cannot connect, by error code. Another account can take the call. */
const UNUSABLE: ReadonlyMap<string, string> = new Map([
  ['userbots.app_missing', 'app_missing'],
  ['userbots.exit.none', 'no_exit'],
  ['userbots.account.sealed', 'session_unreadable'],
]);

/** The `last_error` of an account that could not even connect. Undefined for any other error. */
export const unusableName = (err: unknown): string | undefined => (err instanceof UserbotsError ? UNUSABLE.get(err.code) : undefined);
