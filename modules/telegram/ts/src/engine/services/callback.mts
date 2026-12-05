// The callback codec. Telegram allows 1 to 64 bytes of `callback_data`. A route with its arguments
// that fits goes inline as `ns:action:arg:arg`. A longer one is stored in the session store under a
// hash ref, and the button carries `#<ref>`. The codec never truncates a payload.
import { createHash, createHmac } from 'node:crypto';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import type { SessionStore } from '../../drivers/session/contract.mts';

/** Telegram's limit for `callback_data`, in UTF-8 bytes. */
export const CALLBACK_MAX_BYTES = 64;
/** A route: `<namespace>:<action>`, each lower case, a letter first, at most 32 characters. */
export const ROUTE = /^[a-z][a-z0-9_]{0,31}:[a-z][a-z0-9_]{0,31}$/;
const REF_PREFIX = '#';

export interface CallbackPayload {
  /** `<namespace>:<action>`. */
  route: string;
  args: string[];
}

export type CallbackArg = string | number | boolean;

function escapeArg(arg: string): string {
  return arg.replaceAll('%', '%25').replaceAll(':', '%3A');
}

function unescapeArg(arg: string): string {
  return arg.replaceAll('%3A', ':').replaceAll('%25', '%');
}

/** Checks a route. Throws `telegram.callback.route` with the rule. */
export function checkRoute(route: string): void {
  if (!ROUTE.test(route)) {
    throw new LaunchwrightError('telegram.callback.route', `Callback route "${route}" must be <namespace>:<action>, lower case, a letter first, each at most 32 characters.`, {
      context: { route },
    });
  }
}

/** The inline form of a route and its arguments. It can be longer than 64 bytes. */
export function packCallback(route: string, args: readonly CallbackArg[] = []): string {
  checkRoute(route);
  return [route, ...args.map((a) => escapeArg(String(a)))].join(':');
}

/** Reads an inline form. Returns null for data that is not a route. */
export function unpackCallback(data: string): CallbackPayload | null {
  const parts = data.split(':');
  if (parts.length < 2) return null;
  const route = `${parts[0]}:${parts[1]}`;
  if (!ROUTE.test(route)) return null;
  return { route, args: parts.slice(2).map(unescapeArg) };
}

export function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/** The length of a callback signature: 96 bits of HMAC-SHA256 in base64url (no `:`, no `%`). */
export const SIGNATURE_CHARS = 16;

/** The signature of `data` with `key`. It goes into `callback_data` as one argument. */
export function signCallback(key: Uint8Array, data: string): string {
  return createHmac('sha256', key).update(data).digest('base64url').slice(0, SIGNATURE_CHARS);
}

/** True when `signature` is the signature of `data` with `key`. Compares in constant time. */
export function verifyCallback(key: Uint8Array, data: string, signature: string): boolean {
  return safeEqual(signature, signCallback(key, data));
}

export interface CallbackCodecOptions {
  /** How long a stored payload lives. Default 30 days. */
  refTtlMs?: number;
}

export class CallbackCodec {
  private readonly refTtlMs: number;

  constructor(
    private readonly store: () => SessionStore,
    opts: CallbackCodecOptions = {},
  ) {
    this.refTtlMs = opts.refTtlMs ?? 30 * 24 * 3_600_000;
  }

  /** The ref of a payload: the same payload of the same bot gives the same ref. */
  static refOf(botId: number, data: string): string {
    return REF_PREFIX + createHash('sha256').update(`${botId}\n${data}`).digest('base64url').slice(0, 22);
  }

  private static key(botId: number, ref: string): string {
    return `cb:${botId}:${ref.slice(REF_PREFIX.length)}`;
  }

  /** The `callback_data` of a button: inline when it fits in 64 bytes, else a stored hash ref. */
  async encode(botId: number, route: string, args: readonly CallbackArg[] = []): Promise<string> {
    const data = packCallback(route, args);
    if (byteLength(data) <= CALLBACK_MAX_BYTES) return data;
    const ref = CallbackCodec.refOf(botId, data);
    await this.store().set(CallbackCodec.key(botId, ref), data, this.refTtlMs);
    return ref;
  }

  /**
   * Reads `callback_data`. Returns null for data that is not a route and for a ref whose payload
   * is gone (expired, or lost with a store that is not durable).
   */
  async decode(botId: number, data: string): Promise<CallbackPayload | null> {
    if (!data.startsWith(REF_PREFIX)) return unpackCallback(data);
    const stored = await this.store().get<string>(CallbackCodec.key(botId, data));
    return typeof stored === 'string' ? unpackCallback(stored) : null;
  }
}
