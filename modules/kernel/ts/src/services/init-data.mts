// The Telegram Mini App `initData` check, HMAC form (Telegram "Validating data received via the
// Mini App"). It sits in the kernel so that `auth` checks initData without the `telegram` package.
//   secret = HMAC_SHA256(key = "WebAppData", message = bot token)
//   check  = every field except `hash`, as `key=value`, sorted by key, joined by "\n"
//   hash   = hex(HMAC_SHA256(key = secret, message = check))
// "WebAppData" is the key of the first step, not the message.
// The signature form (Telegram "Validating data for third-party use") needs no bot token: an Ed25519
// signature (`signature`, base64url) over `<bot id>:WebAppData\n` + every field except `hash` and
// `signature`, sorted, with Telegram's public key.
import { createHmac, createPublicKey, verify } from 'node:crypto';
import { LaunchwrightError } from './errors.mts';
import { hmacHex, safeEqual } from './hmac.mts';

export interface InitDataCheckOptions {
  /** Now, in epoch milliseconds. */
  nowMs: number;
  /** The oldest `auth_date`, in seconds. Default 86400 (one day). 0 turns the check off. */
  maxAgeSec?: number;
  /** How far in the future `auth_date` may be (client clock skew), in seconds. Default 60. */
  futureSkewSec?: number;
}

export interface InitDataCheck {
  /** `auth_date`, in seconds since the epoch. */
  authDate: number;
  /** Every field as Telegram sent it, `hash` and `signature` out. JSON fields such as `user` stay text. */
  fields: Record<string, string>;
}

type InitDataReason = 'malformed' | 'signature' | 'expired' | 'future' | 'key';

function initDataError(reason: InitDataReason, message: string): LaunchwrightError {
  return new LaunchwrightError(`kernel.initdata.${reason}`, message, { context: { reason } });
}

/** The data-check string: every field not in `skip`, `key=value`, sorted by key, joined by line feeds. */
export function initDataCheckString(params: URLSearchParams, skip: readonly string[] = ['hash']): string {
  return [...params.entries()]
    .filter(([k]) => !skip.includes(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

function parseInitData(raw: string): URLSearchParams {
  if (typeof raw !== 'string' || raw === '') throw initDataError('malformed', 'initData is empty.');
  const params = new URLSearchParams(raw);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) throw initDataError('malformed', 'initData repeats a field.');
  return params;
}

function checkAuthDate(params: URLSearchParams, opts: InitDataCheckOptions): number {
  const authDate = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(authDate) || authDate <= 0) throw initDataError('malformed', 'initData has no valid auth_date.');
  const now = Math.floor(opts.nowMs / 1000);
  const maxAge = opts.maxAgeSec ?? 86_400;
  const skew = opts.futureSkewSec ?? 60;
  if (authDate > now + skew) throw initDataError('future', `initData auth_date is ${authDate - now} s in the future (at most ${skew} s).`);
  if (maxAge > 0 && now - authDate > maxAge) throw initDataError('expired', `initData is ${now - authDate} s old (at most ${maxAge} s).`);
  return authDate;
}

/**
 * Checks Mini App `initData` with the bot token and `auth_date`, and returns the fields. Throws
 * LaunchwrightError `kernel.initdata.<reason>` (`malformed`, `signature`, `expired`, `future`).
 * The caller reads `user` from the fields and owns its own error codes.
 */
export function verifyInitData(initData: string, botToken: string, opts: InitDataCheckOptions): InitDataCheck {
  if (!botToken) throw initDataError('malformed', 'The bot token is empty.');
  const params = parseInitData(initData);
  const hash = params.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) throw initDataError('malformed', 'initData has no hash.');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  if (!safeEqual(hash, hmacHex(secret, initDataCheckString(params)))) throw initDataError('signature', 'initData hash does not match.');
  return { authDate: checkAuthDate(params, opts), fields: fieldsOf(params) };
}

function fieldsOf(params: URLSearchParams): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [k, v] of params.entries()) if (k !== 'hash' && k !== 'signature') fields[k] = v;
  return fields;
}

/** Telegram's Ed25519 public keys of the signature form, as hex. */
export const TELEGRAM_INIT_DATA_KEYS = {
  production: 'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d',
  test: '40055058a4ee38156a06562e52eece92a771bcd8346a8c4615cb7376eddf72ec',
} as const;

export interface InitDataSignatureOptions extends InitDataCheckOptions {
  /** `production`, `test` (the test environment of Telegram) or the key as 64 hex digits. Default `production`. */
  publicKey?: string;
}

/** The DER prefix of an Ed25519 SubjectPublicKeyInfo: the raw 32-byte key follows it. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
/** A base64url Ed25519 signature: 64 bytes, 86 characters, with or without padding. */
const SIGNATURE = /^[A-Za-z0-9_-]{86}={0,2}$/;

function publicKeyHex(key: string | undefined): string {
  const hex = key === undefined || key === 'production' || key === 'test' ? TELEGRAM_INIT_DATA_KEYS[key ?? 'production'] : key;
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw initDataError('key', 'The Ed25519 public key must be production, test or 32 bytes as hex.');
  return hex;
}

/**
 * Checks the `initData` of the Mini App of bot `botId` by Telegram's Ed25519 signature, with no bot
 * token, then `auth_date`. Returns the fields. Throws LaunchwrightError `kernel.initdata.<reason>`
 * (`malformed`, `signature`, `expired`, `future`, or `key` for a bad public key).
 */
export function verifyInitDataSignature(initData: string, botId: number, opts: InitDataSignatureOptions): InitDataCheck {
  const hex = publicKeyHex(opts.publicKey);
  const params = parseInitData(initData);
  const signature = params.get('signature') ?? '';
  if (!SIGNATURE.test(signature)) throw initDataError('malformed', 'initData has no signature.');
  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' });
  const message = Buffer.from(`${botId}:WebAppData\n${initDataCheckString(params, ['hash', 'signature'])}`, 'utf8');
  if (!verify(null, message, key, Buffer.from(signature, 'base64url'))) throw initDataError('signature', 'initData signature does not match.');
  return { authDate: checkAuthDate(params, opts), fields: fieldsOf(params) };
}
