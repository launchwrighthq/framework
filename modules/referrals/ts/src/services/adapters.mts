// The capture adapters of the framework. Each one reads a referral from one kind of arrival:
// - web: `?ref=<token>[&click_id=<click>][&landing=<id>&variant=<v>][&hold=<id>]`; `ref` may also be
//   `c<code>__<token>`, and `c` is the short name of the click id.
// - telegram: a start payload (`start-payload.mts`).
// - bot: the text `/start <payload>` with the telegram payload.
// - landing: the fields that a landing page sends with its visit.
// A token that is not the shape of `referrals.link.prefix` reads as no referral.
import { arrivalParams, clickIdOfQuery, clickIdOfValue } from './link-params.mts';
import { tokenPattern } from './link-token.mts';
import type { Named } from './registry.mts';
import { readStartPayload, type StartPayload } from './start-payload.mts';

/** A referral that an arrival carried. The capture service adds `via` and `at`. */
export interface ArrivalReferral extends StartPayload {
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

const SHORT_TEXT = /^[A-Za-z0-9._-]{1,64}$/;
/** The base of a web arrival given as a path, such as `/?ref=...`. */
const BASE = 'https://arrival.invalid';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VARIANT = /^[a-z]$/;

/** The landing with its variant, and the offer hold, of a web arrival. Each part needs its shape. */
function landingOf(query: URLSearchParams): Pick<ArrivalReferral, 'landingId' | 'variant' | 'holdId'> {
  const [landingId, variant, holdId] = [query.get('landing') ?? '', query.get('variant') ?? '', query.get('hold') ?? ''];
  return { ...(UUID.test(landingId) && VARIANT.test(variant) ? { landingId, variant } : {}), ...(UUID.test(holdId) ? { holdId } : {}) };
}

/** Reads a start payload whose token has the prefix `prefix`. */
export function parseStartPayload(payload: string, prefix: string): ArrivalReferral | null {
  return readStartPayload(payload, tokenPattern(prefix));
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
      const query = url.searchParams;
      const found = readStartPayload(query.get('ref') ?? '', token);
      if (found === null) return null;
      const clickId = clickIdOfQuery(query);
      const params = arrivalParams(query);
      return {
        token: found.token,
        ...(found.code !== undefined ? { code: found.code } : {}),
        ...landingOf(query),
        ...(clickId !== undefined ? { clickId } : {}),
        ...(params !== undefined ? { params } : {}),
      };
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

/** Adapter `landing`: arrival `{ kind: 'landing', token, landingId, variant?, language?, clickId?, params? }`, with `params` as the text of a query. */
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
      const clickId = clickIdOfValue(str(arrival.clickId));
      const params = arrivalParams(new URLSearchParams(str(arrival.params) ?? ''));
      return { token: t, landingId, ...short('variant'), ...short('language'), ...(clickId !== undefined ? { clickId } : {}), ...(params !== undefined ? { params } : {}) };
    },
  };
}
