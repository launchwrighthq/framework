// The start payload of a Telegram link: `[c<code>__]<token>`, then groups split by `__`.
// - ce_<value>: the click id. p_<name>-<value> and pe_<name>-<value>: a parameter.
// - l_<landing id as 32 hex><variant>: the landing. h_<hold id as 32 hex>: the landing offer hold.
// - c_<click>: a click id as the ad network filled it in. It takes the rest of the payload unsplit.
// Telegram takes only `A-Z a-z 0-9 _ -`, so `ce_` and `pe_` hold an escaped value: each other byte
// is `_` and two hex digits. The file is safe for a browser.
import { arrivalParams, CLICK_PARAM, clickIdOfValue } from './link-params.mts';

/** What a start payload carries. */
export interface StartPayload {
  token: string;
  /** The code of a partner link, 1 to 999. */
  code?: number;
  clickId?: string;
  params?: Record<string, string>;
  landingId?: string;
  variant?: string;
  /** The hold of a landing offer that the visitor claimed before the start. */
  holdId?: string;
}

/** The longest `startapp` value of a Mini App link, in characters. */
export const STARTAPP_PAYLOAD_MAX = 512;
/** The longest `start` value of a bot link, in characters. */
export const START_PAYLOAD_MAX = 64;
/** The highest link code that a payload carries. */
export const PAYLOAD_CODE_MAX = 999;

const SEPARATOR = '__';
/** A `_` before the separator belongs to the value before it. */
const SPLIT = /__(?!_)/;
const RAW_CLICK = `${SEPARATOR}c_`;
const CODE = /^c[1-9][0-9]{0,2}$/;
const LANDING = /^l_([0-9a-f]{32})([a-z])$/;
const HOLD = /^h_([0-9a-f]{32})$/;
const PARAM = /^(pe?)_([^-]+)-(.+)$/;
const PLAIN = /[A-Za-z0-9-]/;
const ESCAPED = /^(?:[A-Za-z0-9-]|_[0-9A-F]{2})+$/;

function escapeByte(byte: number): string {
  const char = String.fromCharCode(byte);
  return PLAIN.test(char) ? char : `_${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}

const escapeValue = (value: string): string => Array.from(new TextEncoder().encode(value), escapeByte).join('');

/** The value of an escaped text, or undefined when the text is not what `escapeValue` gives. */
function unescapeValue(text: string): string | undefined {
  if (!ESCAPED.test(text)) return undefined;
  const bytes = (text.match(/_..|./g) ?? []).map((part) => (part.length > 1 ? Number.parseInt(part.slice(1), 16) : part.charCodeAt(0)));
  const value = new TextDecoder().decode(Uint8Array.from(bytes));
  return escapeValue(value) === text ? value : undefined;
}

const uuidOf = (hex: string): string => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

const headOf = (p: Pick<StartPayload, 'token' | 'code'>): string => (p.code !== undefined && p.code <= PAYLOAD_CODE_MAX ? `c${p.code}${SEPARATOR}${p.token}` : p.token);

/**
 * The start payload of `p`, `max` characters at most. The token is always there. Then the click id,
 * the landing, the hold and the parameters take the room that is left, in this order. A group that
 * does not fit is left out whole, and a shorter one after it can still fit.
 */
export function writeStartPayload(p: StartPayload, max: number = STARTAPP_PAYLOAD_MAX): string {
  const groups = [
    ...(p.clickId !== undefined ? [`ce_${escapeValue(p.clickId)}`] : []),
    ...(p.landingId !== undefined && p.variant !== undefined ? [`l_${p.landingId.replaceAll('-', '')}${p.variant}`] : []),
    ...(p.holdId !== undefined ? [`h_${p.holdId.replaceAll('-', '')}`] : []),
    ...Object.entries(p.params ?? {}).map(([name, value]) => `pe_${name}-${escapeValue(value)}`),
  ];
  let out = headOf(p);
  for (const group of groups) if (out.length + SEPARATOR.length + group.length <= max) out += SEPARATOR + group;
  return out;
}

/**
 * The start payload that a partner copies into an ad network, with `{name}` for each name. The
 * network fills the values in as they are, so the click id stands last: its group takes the rest.
 */
export function startPayloadTemplate(p: Pick<StartPayload, 'token' | 'code'>, names: readonly string[]): string {
  const params = names.filter((name) => name !== CLICK_PARAM).map((name) => `p_${name}-{${name}}`);
  return [headOf(p), ...params, ...(names.includes(CLICK_PARAM) ? [`c_{${CLICK_PARAM}}`] : [])].join(SEPARATOR);
}

/** The name and the value of a parameter group, or none. */
function paramOf(group: string): [string, string][] {
  const [, kind, name, text] = PARAM.exec(group) ?? [];
  if (name === undefined || text === undefined) return [];
  const value = kind === 'pe' ? unescapeValue(text) : text;
  return value === undefined ? [] : [[name, value]];
}

/** The first match of `pattern` in the groups. */
const matchOf = (groups: readonly string[], pattern: RegExp): RegExpExecArray | undefined => groups.map((g) => pattern.exec(g)).find((m) => m !== null) ?? undefined;

/**
 * Reads a start payload whose token matches `token`. Null when the payload does not start with a
 * token or a code and a token. A group that is unknown or not valid is left out, and the rest stays.
 */
export function readStartPayload(payload: string, token: RegExp): StartPayload | null {
  const at = payload.indexOf(RAW_CLICK);
  const all = (at < 0 ? payload : payload.slice(0, at)).split(SPLIT);
  const [first = '', second = ''] = all;
  const coded = CODE.test(first) && token.test(second);
  if (!coded && !token.test(first)) return null;
  const groups = all.slice(coded ? 2 : 1);
  const escaped = groups.find((g) => g.startsWith('ce_'));
  const clickId = clickIdOfValue(escaped !== undefined ? unescapeValue(escaped.slice(3)) : at < 0 ? undefined : payload.slice(at + RAW_CLICK.length));
  const params = arrivalParams(groups.flatMap(paramOf));
  const [, landing, variant] = matchOf(groups, LANDING) ?? [];
  const [, hold] = matchOf(groups, HOLD) ?? [];
  return {
    token: coded ? second : first,
    ...(coded ? { code: Number(first.slice(1)) } : {}),
    ...(clickId !== undefined ? { clickId } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(landing !== undefined && variant !== undefined ? { landingId: uuidOf(landing), variant } : {}),
    ...(hold !== undefined ? { holdId: uuidOf(hold) } : {}),
  };
}
