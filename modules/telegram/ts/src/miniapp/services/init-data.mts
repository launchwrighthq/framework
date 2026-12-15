// The Mini App `initData` check. It is a pure function with no I/O and no dependency on the rest of
// this module.
//
// Both forms, the HMAC form (Telegram "Validating data received via the Mini App") and the Ed25519
// signature form (third-party validation), run in `@launchwrighthq/kernel/crypto`, the same checks
// that `auth` calls. This file reads the fields and keeps the `telegram.initdata.*` error codes.
import { createHmac } from 'node:crypto';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import {
  verifyInitData as checkInitData,
  verifyInitDataSignature as checkInitDataSignature,
  hmacHex,
  initDataCheckString,
  TELEGRAM_INIT_DATA_KEYS,
} from '@launchwrighthq/kernel/crypto';

/** Telegram's Ed25519 public keys for the signature form (hex). */
export { TELEGRAM_INIT_DATA_KEYS };

export interface InitDataUser {
  id: number;
  isBot: boolean;
  firstName: string;
  lastName: string;
  username: string;
  languageCode: string;
  photoUrl: string;
  isPremium: boolean;
  allowsWriteToPm: boolean;
}

export interface InitDataChat {
  id: number;
  type: string;
  title: string;
  username: string;
}

export interface VerifiedInitData {
  user: InitDataUser;
  /** The `startapp` value. Empty when absent. */
  startParam: string;
  /** Seconds since the epoch. */
  authDate: number;
  queryId: string;
  chatType: string;
  chatInstance: string;
  chat?: InitDataChat;
  receiver?: InitDataUser;
  /** Every field as Telegram sent it, `hash` and `signature` out. */
  fields: Record<string, string>;
}

export type InitDataReason = 'malformed' | 'signature' | 'expired' | 'future' | 'no_user';

export interface InitDataOptions {
  /** The oldest `auth_date` in seconds. Default 86400 (one day). 0 turns the check off. */
  maxAgeSec?: number;
  /** How far in the future `auth_date` may be (client clock skew), in seconds. Default 60. */
  futureSkewSec?: number;
  /** Now, in seconds since the epoch. */
  now?: number;
}

export const DEFAULT_INIT_DATA_MAX_AGE_SEC = 86_400;
export const DEFAULT_INIT_DATA_FUTURE_SKEW_SEC = 60;

function initDataError(reason: InitDataReason, message: string): LaunchwrightError {
  return new LaunchwrightError(`telegram.initdata.${reason}`, message, { context: { reason } });
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseJson(raw: string | null, field: string): Record<string, unknown> | undefined {
  if (raw === null) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new LaunchwrightError('telegram.initdata.malformed', `initData field ${field} is not JSON.`, { cause, context: { reason: 'malformed', field } });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw initDataError('malformed', `initData field ${field} is not a JSON object.`);
  return value as Record<string, unknown>;
}

function userOf(raw: Record<string, unknown> | undefined): InitDataUser | undefined {
  if (!raw) return undefined;
  const id = raw.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return undefined;
  return {
    id,
    isBot: raw.is_bot === true,
    firstName: str(raw.first_name),
    lastName: str(raw.last_name),
    username: str(raw.username),
    languageCode: str(raw.language_code),
    photoUrl: str(raw.photo_url),
    isPremium: raw.is_premium === true,
    allowsWriteToPm: raw.allows_write_to_pm === true,
  };
}

function nowOf(opts: InitDataOptions): number {
  return opts.now ?? Math.floor(systemClock.now() / 1000);
}

/** Builds the result from the checked fields, `hash` and `signature` out. */
function payload(fields: Record<string, string>, authDate: number): VerifiedInitData {
  const user = userOf(parseJson(fields.user ?? null, 'user'));
  if (!user) throw initDataError('no_user', 'initData has no user with a valid id.');
  const chatRaw = parseJson(fields.chat ?? null, 'chat');
  const receiver = userOf(parseJson(fields.receiver ?? null, 'receiver'));
  return {
    user,
    startParam: fields.start_param ?? '',
    authDate,
    queryId: fields.query_id ?? '',
    chatType: fields.chat_type ?? '',
    chatInstance: fields.chat_instance ?? '',
    ...(chatRaw && typeof chatRaw.id === 'number'
      ? { chat: { id: chatRaw.id, type: str(chatRaw.type), title: str(chatRaw.title), username: str(chatRaw.username) } }
      : {}),
    ...(receiver ? { receiver } : {}),
    fields,
  };
}

/** A `kernel.initdata.<reason>` error as `telegram.initdata.<reason>`, with the kernel error as the cause. */
function asTelegramError(cause: unknown): unknown {
  if (!(cause instanceof LaunchwrightError) || !cause.code.startsWith('kernel.initdata.')) return cause;
  const reason = cause.code.slice('kernel.initdata.'.length);
  return new LaunchwrightError(`telegram.initdata.${reason}`, cause.message, { cause, context: { reason } });
}

/**
 * Checks Mini App `initData` with the bot token (the HMAC form) and returns its payload. Throws
 * `LaunchwrightError` with code `telegram.initdata.<reason>`: `malformed`, `signature`, `expired`,
 * `future` or `no_user`. It never returns a partly trusted result.
 */
export function verifyInitData(raw: string, botToken: string, opts: InitDataOptions = {}): VerifiedInitData {
  let checked: ReturnType<typeof checkInitData>;
  try {
    checked = checkInitData(raw, botToken, {
      nowMs: nowOf(opts) * 1000,
      maxAgeSec: opts.maxAgeSec ?? DEFAULT_INIT_DATA_MAX_AGE_SEC,
      futureSkewSec: opts.futureSkewSec ?? DEFAULT_INIT_DATA_FUTURE_SKEW_SEC,
    });
  } catch (cause) {
    throw asTelegramError(cause);
  }
  return payload(checked.fields, checked.authDate);
}

/**
 * Checks `initData` with Telegram's Ed25519 signature (third-party validation) through the kernel:
 * no bot token, only the bot id and Telegram's public key. Default key: production. Same errors as
 * `verifyInitData`, and `telegram.initdata.key` for a bad key.
 */
export function verifyInitDataSignature(raw: string, botId: number, opts: InitDataOptions & { publicKey?: string } = {}): VerifiedInitData {
  let checked: ReturnType<typeof checkInitDataSignature>;
  try {
    checked = checkInitDataSignature(raw, botId, {
      nowMs: nowOf(opts) * 1000,
      maxAgeSec: opts.maxAgeSec ?? DEFAULT_INIT_DATA_MAX_AGE_SEC,
      futureSkewSec: opts.futureSkewSec ?? DEFAULT_INIT_DATA_FUTURE_SKEW_SEC,
      ...(opts.publicKey !== undefined ? { publicKey: opts.publicKey } : {}),
    });
  } catch (cause) {
    throw asTelegramError(cause);
  }
  return payload(checked.fields, checked.authDate);
}

/**
 * Signs fields as Telegram does (the HMAC form), for tests. Returns the `initData` string. The
 * `testing` export of this module re-exports it as `signInitDataForTest`.
 */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const params = new URLSearchParams(fields);
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', hmacHex(secret, initDataCheckString(params)));
  return params.toString();
}
