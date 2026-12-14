// The capture adapters of the framework. Each one reads a referral from one kind of arrival:
// - web: `?ref=<token>[&c=<click>]`; `ref` may also be `c<code>__<token>`.
// - telegram: the start payload `c<code>__<token>[__c_<click>]`, or `<token>[__c_<click>]`.
// - bot: the text `/start <payload>` with the telegram payload.
// - landing: the fields that a landing page sends with its visit.
// A token that is not the shape of `referrals.link.prefix` reads as no referral.
import { tokenPattern } from './link-token.mts';
import type { Named } from './registry.mts';

/** A referral that an arrival carried. The capture service adds `via` and `at`. */
export interface ArrivalReferral {
  token: string;
  /** The code of a partner link, from a `c<code>` group. */
  code?: number;
  clickId?: string;
  params?: Record<string, string>;
  landingId?: string;
  variant?: string;
  language?: string;
}

/** The value of `auth.visitors.referral` that a capture writes. */
export interface HeldReferral extends ArrivalReferral {
  /** The name of the adapter that read it. */
  via: string;
  /** ISO time of the capture. */
  at: string;
  /** The kind of the link of the token: `user` or `partner`. A source rule of `audience` reads it. */
  linkKind?: string;
}

/** One arrival. `kind` names the adapter; the other fields are the input of that adapter. */
export interface Arrival {
  kind: string;
  [field: string]: unknown;
}

export interface CaptureAdapter extends Named {
  /** The referral of an arrival of this kind, or null when it carries none. */
  parse(arrival: Arrival): ArrivalReferral | null;
}

const SEPARATOR = '__';
const CODE = /^c[1-9][0-9]{0,2}$/;
const CLICK = /^[A-Za-z0-9._~-]{1,200}$/;
const PARAM_NAME = /^[a-z][a-z0-9_]{0,31}$/;
const PARAM_VALUE_MAX = 200;
const PARAMS_MAX = 20;
const SHORT_TEXT = /^[A-Za-z0-9._-]{1,64}$/;
/** The base of a web arrival given as a path, such as `/?ref=...`. */
const BASE = 'https://arrival.invalid';

/** The params of a web arrival: the query keys other than `ref` and `c`, at most 20, each value at most 200 characters. */
function webParams(query: URLSearchParams): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const [name, value] of query) {
    if (name === 'ref' || name === 'c' || !PARAM_NAME.test(name) || value === '' || value.length > PARAM_VALUE_MAX || name in out) continue;
    out[name] = value;
    if (Object.keys(out).length === PARAMS_MAX) break;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** `c<code>__<token>` or `<token>` as the token and the code. Null when no token is there. */
function splitCode(value: string, token: RegExp): { token: string; code?: number } | null {
  const [first = '', second, ...rest] = value.split(SEPARATOR);
  if (second === undefined) return token.test(first) ? { token: first } : null;
  if (rest.length > 0 || !CODE.test(first) || !token.test(second)) return null;
  return { token: second, code: Number(first.slice(1)) };
}

/** Reads a start payload: the click group `c_<click>` takes the rest of the payload unsplit. */
export function parseStartPayload(payload: string, prefix: string): ArrivalReferral | null {
  const token = tokenPattern(prefix);
  const at = payload.indexOf(`${SEPARATOR}c_`);
  const head = at < 0 ? payload : payload.slice(0, at);
  const click = at < 0 ? undefined : payload.slice(at + SEPARATOR.length + 2);
  const found = splitCode(head, token);
  if (found === null) return null;
  return { ...found, ...(click !== undefined && CLICK.test(click) ? { clickId: click } : {}) };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Adapter `web`: arrival `{ kind: 'web', url }`. */
export function webAdapter(prefix: string): CaptureAdapter {
  const token = tokenPattern(prefix);
  return {
    name: 'web',
    parse(arrival) {
      const raw = str(arrival.url) ?? '';
      if (!URL.canParse(raw, BASE)) return null;
      const url = new URL(raw, BASE);
      const found = splitCode(url.searchParams.get('ref') ?? '', token);
      if (found === null) return null;
      const click = url.searchParams.get('c') ?? '';
      const params = webParams(url.searchParams);
      return { ...found, ...(CLICK.test(click) ? { clickId: click } : {}), ...(params !== undefined ? { params } : {}) };
    },
  };
}

/** Adapter `telegram`: arrival `{ kind: 'telegram', startParam }`, the `start_param` of a Mini App launch. */
export function telegramAdapter(prefix: string): CaptureAdapter {
  return { name: 'telegram', parse: (arrival) => parseStartPayload(str(arrival.startParam) ?? '', prefix) };
}

/** Adapter `bot`: arrival `{ kind: 'bot', text }`, the message `/start <payload>` (or `/start@bot <payload>`). */
export function botAdapter(prefix: string): CaptureAdapter {
  return {
    name: 'bot',
    parse(arrival) {
      const match = /^\/start(?:@\w+)?\s+(\S+)\s*$/.exec(str(arrival.text) ?? '');
      return match?.[1] === undefined ? null : parseStartPayload(match[1], prefix);
    },
  };
}

/** Adapter `landing`: arrival `{ kind: 'landing', token, landingId, variant?, language?, clickId? }`. */
export function landingAdapter(prefix: string): CaptureAdapter {
  const token = tokenPattern(prefix);
  return {
    name: 'landing',
    parse(arrival) {
      const t = str(arrival.token) ?? '';
      const landingId = str(arrival.landingId) ?? '';
      if (!token.test(t) || !SHORT_TEXT.test(landingId)) return null;
      const short = (key: string): Record<string, string> => {
        const v = str(arrival[key]);
        return v !== undefined && SHORT_TEXT.test(v) ? { [key]: v } : {};
      };
      const click = str(arrival.clickId);
      return { token: t, landingId, ...short('variant'), ...short('language'), ...(click !== undefined && CLICK.test(click) ? { clickId: click } : {}) };
    },
  };
}
