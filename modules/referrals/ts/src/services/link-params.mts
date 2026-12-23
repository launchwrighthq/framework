// What a link may carry and what a claim keeps of it: one rule for the name of a parameter, one for
// its value and one for the click id. The capture, the claim, the link input and the console use
// these rules. The file is safe for a browser: it imports nothing.

/** What a link opens in place of the main page: an item of a content target of the product. */
export interface LinkTarget {
  kind: string;
  key: string;
  position?: number | undefined;
}

/** One row of the parameter table of a link. `from` reads the parameter under another query name. */
export interface LinkParam {
  name: string;
  from?: string | undefined;
  enabled: boolean;
  required: boolean;
}

/** What an arrival carried, before the table of its link applies. */
export interface ArrivedParams {
  clickId?: string | null | undefined;
  params?: Readonly<Record<string, string>> | null | undefined;
}

/** What a link keeps of an arrival. Each part is null when it is empty. */
export interface AppliedParams {
  clickId: string | null;
  params: Record<string, string> | null;
  /** The names of the required rows that came empty. */
  missing: string[] | null;
}

/** The parameter that holds the click id. Its value goes to the click id, never into the parameters. */
export const CLICK_PARAM = 'click_id';
/** The query keys of the click id. The first one with a valid click id wins. */
export const CLICK_KEYS = [CLICK_PARAM, 'c'] as const;
/** The click ids that the ad networks add to an address. A partner never lists them, and the conversion of a payment needs them. */
export const VENDOR_CLICK_KEYS = ['fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid'] as const;
/** The query keys that a web arrival reads itself, so no parameter takes their name. */
export const RESERVED_LINK_KEYS = ['ref', 'c', 'landing', 'variant', 'hold'] as const;

export const CLICK_ID_MAX = 1024;
export const LINK_PARAM_NAME_MAX = 32;
export const LINK_PARAM_VALUE_MAX = 200;
/** The most parameters that one arrival holds. */
export const ARRIVAL_PARAMS_MAX = 20;

const CLICK_ID = new RegExp(`^[A-Za-z0-9._~+/=-]{1,${CLICK_ID_MAX}}$`);
/** No `_` at the start and no `__`, which ends a group of a start payload. */
const NAME = new RegExp(`^(?!_)(?!.*__)[A-Za-z0-9_]{1,${LINK_PARAM_NAME_MAX}}$`);
const VALUE = new RegExp(`^\\P{Cc}{1,${LINK_PARAM_VALUE_MAX}}$`, 'u');
/** A `{name}` of a copied address that no network filled in. */
const PLACEHOLDER = /^\{.*\}$/;

/** 1 to 32 letters of either case, digits or `_`, with no `_` at the start and no `__`. */
export const isLinkParamName = (name: string): boolean => NAME.test(name);

/** 1 to 200 characters with no control character. */
export const isLinkParamValue = (value: string): boolean => VALUE.test(value);

/**
 * The click id of a raw value, or undefined: 1 to 1024 letters, digits and `. _ ~ + / = -`. A query
 * parser reads a bare `+` as a space, and a click id holds no space, so a space becomes `+` again.
 */
export function clickIdOfValue(value: string | null | undefined): string | undefined {
  const id = value?.replaceAll(' ', '+') ?? '';
  return CLICK_ID.test(id) ? id : undefined;
}

/** The click id of a query, from `click_id` or `c`. */
export function clickIdOfQuery(query: URLSearchParams): string | undefined {
  return CLICK_KEYS.map((key) => clickIdOfValue(query.get(key))).find((id) => id !== undefined);
}

/**
 * The parameters of an arrival, 20 at most: the first valid value of each valid name that no
 * reserved key and no click key holds. A placeholder that no network filled in is no value. A value can be as long as a click id, because the table of
 * the link can read the click id from any name.
 */
export function arrivalParams(entries: Iterable<readonly [string, string]>): Record<string, string> | undefined {
  const taken = new Set<string>([...RESERVED_LINK_KEYS, ...CLICK_KEYS]);
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (taken.has(name) || !isLinkParamName(name) || PLACEHOLDER.test(value) || !(isLinkParamValue(value) || clickIdOfValue(value) !== undefined)) continue;
    taken.add(name);
    out[name] = value;
    if (Object.keys(out).length === ARRIVAL_PARAMS_MAX) break;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The value that `name` takes from the source `source` of an arrival, or undefined when it is absent or not valid. */
function valueFrom(arrived: ArrivedParams, source: string, name: string): string | undefined {
  const params = arrived.params ?? {};
  const raw = source === CLICK_PARAM ? arrived.clickId : Object.hasOwn(params, source) ? params[source] : undefined;
  if (name === CLICK_PARAM) return clickIdOfValue(raw);
  return raw != null && isLinkParamValue(raw) && !PLACEHOLDER.test(raw) ? raw : undefined;
}

/**
 * Applies the parameter table of a link to an arrival. Each name reads the sources of its enabled
 * rows in order, then its own name, and keeps the first valid value. A parameter that no enabled
 * row names is dropped, except a click id of `VENDOR_CLICK_KEYS`. The click id stays when the table has no row for it, and goes when its rows
 * are off. Apply the table once: a second pass can fill a row that reads the name of another row.
 */
export function applyLinkParams(table: readonly LinkParam[], arrived: ArrivedParams): AppliedParams {
  const enabled = table.filter((row) => row.enabled);
  const params: Record<string, string> = {};
  const missing: string[] = [];
  let clickId = table.some((row) => row.name === CLICK_PARAM) ? null : (clickIdOfValue(arrived.clickId) ?? null);
  for (const name of new Set(enabled.map((row) => row.name))) {
    const rows = enabled.filter((row) => row.name === name);
    const value = [...rows.map((row) => row.from ?? name), name].map((source) => valueFrom(arrived, source, name)).find((v) => v !== undefined);
    if (value === undefined) {
      if (rows.some((row) => row.required)) missing.push(name);
    } else if (name === CLICK_PARAM) clickId = value;
    else params[name] = value;
  }
  // The vendor click ids stand last: a start payload that is too short leaves out the last groups.
  for (const name of VENDOR_CLICK_KEYS) {
    const id = table.some((row) => row.name === name) ? undefined : clickIdOfValue(arrived.params?.[name]);
    if (id !== undefined) params[name] = id;
  }
  return { clickId, params: Object.keys(params).length > 0 ? params : null, missing: missing.length > 0 ? missing : null };
}

/** The names that a copied address shows as `{name}`: each enabled row that reads its own name. */
export function placeholderNames(table: readonly LinkParam[]): string[] {
  return table.filter((row) => row.enabled && (row.from === undefined || row.from === row.name)).map((row) => row.name);
}
