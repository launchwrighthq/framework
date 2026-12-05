import { LaunchwrightError } from '@launchwrighthq/kernel';
import { EdgeBaseDriver, type EdgeDeps, keyName, requireKey } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState, Json } from '../../services/state.mts';
import { WAF_SPEC_VERSION, type WafAction, type WafDriver, type WafRule, type WafSettings, wafValue } from './contract.mts';

interface SingleCondition {
  type: 'single';
  field: string;
  operator: string;
  value: string;
}

interface GroupCondition {
  type: 'group';
  group_operator: 'any' | 'all';
  conditions: SingleCondition[];
}

type Condition = SingleCondition | GroupCondition;

interface RuleWire {
  id: string;
  description: string;
  conditions?: Condition[];
  actions?: Array<{ type: string }>;
}

const ACTIONS: Record<Exclude<WafAction, 'log'>, string> = { block: 'block', challenge: 'browser_challenge' };

/** One condition for a list: a single condition for one value, else a group with `any`. */
function listCondition(field: string, operator: string, values: string[]): Condition[] {
  if (values.length === 0) return [];
  const singles = values.map((value): SingleCondition => ({ type: 'single', field, operator, value }));
  return singles.length === 1 ? singles : [{ type: 'group', group_operator: 'any', conditions: singles }];
}

/** The Next-Gen WAF conditions of a rule: path prefixes as `like` with `*`, countries and addresses as `equals`. */
export function ngwafConditions(r: WafRule): Condition[] {
  return [
    ...listCondition('path', 'like', r.paths.map((p) => `${p}*`)),
    ...listCondition('country', 'equals', r.countries),
    ...listCondition('ip', 'equals', r.ips),
  ];
}

/** The neutral value of a Fastly rule, or the raw rule when this driver did not write its shape. */
function ruleValue(rule: RuleWire): Json {
  const lists: Record<string, string[]> = { path: [], country: [], ip: [] };
  for (const c of rule.conditions ?? []) {
    const singles = c.type === 'group' ? (c.group_operator === 'any' ? c.conditions : []) : [c];
    if (singles.length === 0) return { raw: rule as unknown as Json };
    for (const s of singles) {
      const want = s.field === 'path' ? 'like' : 'equals';
      const list = lists[s.field];
      if (list === undefined || s.operator !== want) return { raw: rule as unknown as Json };
      list.push(s.field === 'path' ? s.value.replace(/\*$/, '') : s.value);
    }
  }
  const type = rule.actions?.[0]?.type;
  const action = (Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>).find((a) => ACTIONS[a] === type);
  if (action === undefined) return { raw: rule as unknown as Json };
  return wafValue({ action, paths: lists.path ?? [], countries: lists.country ?? [], ips: lists.ip ?? [] });
}

/**
 * Fastly Next-Gen WAF request rules of a workspace (`workspaceId`) through
 * `/ngwaf/v1/workspaces/{id}/rules`. A rule is found by its description. `block` maps to
 * `block`, `challenge` to `browser_challenge`. Next-Gen WAF request rules have no log action, so
 * `log` is refused with `edge.waf.action`.
 */
export class FastlyWafDriver extends EdgeBaseDriver<WafSettings> implements WafDriver {
  private readonly api: FastlyApi;
  private readonly workspace: string;
  private readonly ids = new Map<string, string>();

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'waf', WAF_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'waf');
    this.workspace = encodeURIComponent(requireKey(cfg, 'fastly', 'waf', 'workspaceId'));
  }

  async read(s: WafSettings): Promise<EdgeState> {
    const list = await this.api.call<{ data: RuleWire[] }>('GET', `/ngwaf/v1/workspaces/${this.workspace}/rules?limit=100`);
    const out: EdgeState = {};
    for (const r of s.rules) {
      const found = list.data.find((x) => x.description === r.description);
      if (found === undefined) continue;
      this.ids.set(r.description, found.id);
      out[`rule ${r.description}`] = ruleValue(found);
    }
    return out;
  }

  async apply(s: WafSettings, changes: readonly EdgeChange[]): Promise<void> {
    for (const c of changes) {
      const description = keyName(c.key, 'rule');
      const r = s.rules.find((x) => x.description === description);
      if (r === undefined) continue;
      if (r.action === 'log') {
        throw new LaunchwrightError('edge.waf.action', `Fastly Next-Gen WAF request rules have no log action (rule "${description}"). Use block or challenge.`, {
          context: { provider: 'fastly', rule: description },
        });
      }
      const body = {
        type: 'request',
        description,
        enabled: true,
        group_operator: 'all',
        conditions: ngwafConditions(r),
        actions: [{ type: ACTIONS[r.action] }],
      };
      const id = this.ids.get(description);
      if (c.action === 'update' && id !== undefined) await this.api.call('PATCH', `/ngwaf/v1/workspaces/${this.workspace}/rules/${encodeURIComponent(id)}`, { json: body });
      else await this.api.call('POST', `/ngwaf/v1/workspaces/${this.workspace}/rules`, { json: body });
    }
  }
}
