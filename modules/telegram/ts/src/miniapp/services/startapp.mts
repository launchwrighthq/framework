// The `startapp` codec. Telegram allows at most 512 characters of `A-Z a-z 0-9 _ -` in a
// `startapp` (and `start`) parameter. Short fields go readable: `ref-abc_c-spring`. Any other
// value goes as `_` + base64url of JSON. The codec never truncates: a payload over the limit
// throws, so the caller stores it and passes a short id instead.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export const STARTAPP_MAX_LENGTH = 512;
const ALLOWED = /^[A-Za-z0-9_-]*$/;
const KEY = /^[a-z][a-z0-9]{0,15}$/;
const VALUE = /^[A-Za-z0-9]{1,64}$/;
const PACKED = '_';

export type StartAppFields = Record<string, string>;

/** Encodes fields as a `startapp` value. Throws `telegram.startapp.too_long` over `maxLength`. */
export function encodeStartApp(fields: StartAppFields, opts: { maxLength?: number } = {}): string {
  const max = Math.min(opts.maxLength ?? STARTAPP_MAX_LENGTH, STARTAPP_MAX_LENGTH);
  const entries = Object.entries(fields);
  if (entries.length === 0) return '';
  const readable = entries.every(([k, v]) => KEY.test(k) && VALUE.test(v));
  const out = readable ? entries.map(([k, v]) => `${k}-${v}`).join('_') : PACKED + Buffer.from(JSON.stringify(fields), 'utf8').toString('base64url');
  if (out.length > max) {
    throw new LaunchwrightError('telegram.startapp.too_long', `The startapp value is ${out.length} characters (at most ${max}). Store the payload and pass its id.`, {
      context: { length: out.length, max },
    });
  }
  return out;
}

/** Decodes a `startapp` value. Throws `telegram.startapp.invalid` for a value that this codec did not write. */
export function decodeStartApp(value: string): StartAppFields {
  if (value === '') return {};
  if (value.length > STARTAPP_MAX_LENGTH || !ALLOWED.test(value)) throw invalid('it has characters outside A-Z a-z 0-9 _ -');
  if (value.startsWith(PACKED)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(value.slice(1), 'base64url').toString('utf8'));
    } catch (cause) {
      throw new LaunchwrightError('telegram.startapp.invalid', 'The startapp value is not valid: the packed form is not JSON.', { cause });
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalid('the packed form is not an object');
    const out: StartAppFields = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== 'string') throw invalid(`field ${k} is not a string`);
      out[k] = v;
    }
    return out;
  }
  const out: StartAppFields = {};
  for (const pair of value.split('_')) {
    const at = pair.indexOf('-');
    const k = pair.slice(0, at);
    const v = pair.slice(at + 1);
    if (at <= 0 || !KEY.test(k) || !VALUE.test(v) || k in out) throw invalid(`pair "${pair}" is not key-value`);
    out[k] = v;
  }
  return out;
}

function invalid(reason: string): LaunchwrightError {
  return new LaunchwrightError('telegram.startapp.invalid', `The startapp value is not valid: ${reason}.`, { context: { reason } });
}

/**
 * A Mini App link: `https://t.me/<bot>/<app>?startapp=<value>` with an app short name, or
 * `https://t.me/<bot>?startapp=<value>` for the bot's main Mini App.
 */
export function miniAppLink(botUsername: string, fields: StartAppFields = {}, opts: { app?: string; mode?: 'compact' | 'fullscreen' } = {}): string {
  const base = `https://t.me/${botUsername.replace(/^@/, '')}${opts.app ? `/${opts.app}` : ''}`;
  const params = new URLSearchParams();
  const value = encodeStartApp(fields);
  if (value !== '' || !opts.app) params.set('startapp', value);
  if (opts.mode) params.set('mode', opts.mode);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}
