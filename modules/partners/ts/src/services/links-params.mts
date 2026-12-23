// The rules of the parameter table of a link. The server refuses a write with them, and the link
// dialog shows the same fault beside its row. The file is safe for a browser.
import { CLICK_PARAM, isLinkParamName, type LinkParam, RESERVED_LINK_KEYS } from '@launchwrighthq/referrals/client';

/** The names that every link offers: the click id, the five UTM names and two sub ids. */
export const SYSTEM_LINK_PARAMS = [CLICK_PARAM, 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'sub1', 'sub2'] as const;

/** Rows beyond the system names: a custom name, or a second source of a system name. */
export const CUSTOM_LINK_PARAMS_MAX = 5;
export const LINK_PARAMS_MAX = SYSTEM_LINK_PARAMS.length + CUSTOM_LINK_PARAMS_MAX;

/** The parameters of a new link: the click id, not required. */
export const DEFAULT_LINK_PARAMS: readonly LinkParam[] = [{ name: CLICK_PARAM, enabled: true, required: false }];

export type ParamFaultCode = 'param_name' | 'param_reserved' | 'param_source_ours' | 'param_source_custom' | 'param_duplicate';

export interface ParamFault {
  code: ParamFaultCode;
  /** The name that the row cannot use. */
  param: string;
}

const isSystem = (name: string): boolean => (SYSTEM_LINK_PARAMS as readonly string[]).includes(name);
const sourceOf = (p: LinkParam): string => p.from ?? p.name;

/** The fault of one row alone: a bad name, a reserved name, or a custom name that reads another custom name. */
function rowFault(p: LinkParam): ParamFault | null {
  for (const param of [p.name, sourceOf(p)]) {
    if (!isLinkParamName(param)) return { code: 'param_name', param };
    if ((RESERVED_LINK_KEYS as readonly string[]).includes(param)) return { code: 'param_reserved', param };
  }
  const from = sourceOf(p);
  if (from === p.name) return null;
  if (isSystem(from)) return { code: 'param_source_ours', param: from };
  return isSystem(p.name) ? null : { code: 'param_source_custom', param: p.name };
}

/** The fault of each row, or null for a good one. A row that reads the name of a row before it has the fault `param_duplicate`. */
export function paramFaults(params: readonly LinkParam[]): Array<ParamFault | null> {
  return params.map((p, i) => {
    const param = sourceOf(p);
    return rowFault(p) ?? (params.slice(0, i).some((other) => sourceOf(other) === param) ? { code: 'param_duplicate', param } : null);
  });
}

/** True when the table has more than 5 rows beside the first row of each system name. */
export function tooManyParams(params: readonly LinkParam[]): boolean {
  const system = new Set(params.map((p) => p.name).filter(isSystem)).size;
  return params.length - system > CUSTOM_LINK_PARAMS_MAX;
}
