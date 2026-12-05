import { BunnyApi } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps, keyName } from '../../services/driver.mts';
import { canonical, type EdgeChange, type EdgeState, type Json } from '../../services/state.mts';
import { WAF_SPEC_VERSION, type WafAction, type WafDriver, type WafRule, type WafSettings, wafValue } from './contract.mts';

/** `WafRuleActionType` of the Shield API: 1 Block, 2 Log, 3 Challenge. */
const ACTION: Record<WafAction, number> = { block: 1, log: 2, challenge: 3 };
/** `WafRuleOperatorType`: 0 BEGINSWITH, 12 WITHIN, 13 IPMATCH, 14 RX. */
const OP = { beginsWith: 0, within: 12, ipMatch: 13, regex: 14 } as const;
/** `WafRuleSeverityType` 1 is WARNING. */
const SEVERITY_WARNING = 1;

interface Condition {
  variableTypes: Record<string, string>;
  operatorType: number;
  value: string;
}

interface RuleConfiguration extends Condition {
  actionType: number;
  severityType: number;
  transformationTypes: number[];
  chainedRuleConditions: Condition[];
}

interface CustomRule {
  id: number;
  ruleName?: string | null;
  ruleDescription?: string | null;
  ruleConfiguration?: Partial<RuleConfiguration> | null;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * The Shield rule of a neutral rule. Each list is one condition; the first one is the rule and the
 * others are chained, so a request must match each list. Paths use BEGINSWITH (one path) or RX (more).
 */
function ruleConfiguration(r: Pick<WafRule, 'action' | 'paths' | 'countries' | 'ips'>): RuleConfiguration {
  const conditions: Condition[] = [];
  if (r.paths.length === 1) conditions.push({ variableTypes: { REQUEST_URI: '' }, operatorType: OP.beginsWith, value: r.paths[0] ?? '' });
  if (r.paths.length > 1) conditions.push({ variableTypes: { REQUEST_URI: '' }, operatorType: OP.regex, value: `^(?:${r.paths.map(escapeRegex).join('|')})` });
  if (r.countries.length > 0) conditions.push({ variableTypes: { GEO: 'COUNTRY_CODE' }, operatorType: OP.within, value: r.countries.join(' ') });
  if (r.ips.length > 0) conditions.push({ variableTypes: { REMOTE_ADDR: '' }, operatorType: OP.ipMatch, value: r.ips.join(',') });
  const [first, ...rest] = conditions;
  return { ...(first as Condition), actionType: ACTION[r.action], severityType: SEVERITY_WARNING, transformationTypes: [], chainedRuleConditions: rest };
}

/** The fields of `actual` that `expected` names, so extra fields of the API answer do not count as a change. */
function pick(actual: unknown, expected: object): Json {
  const a = (actual ?? {}) as Record<string, unknown>;
  const e = expected as Record<string, unknown>;
  return Object.fromEntries(Object.keys(e).map((k) => [k, (a[k] ?? (Array.isArray(e[k]) ? [] : null)) as Json]));
}

/** True when the rule at Bunny has the fields and the chained conditions that this driver writes. */
function sameRule(actual: Partial<RuleConfiguration> | null | undefined, expected: RuleConfiguration): boolean {
  const { chainedRuleConditions: wantChain, ...want } = expected;
  const gotChain = actual?.chainedRuleConditions ?? [];
  if (canonical(pick(actual, want)) !== canonical(want as unknown as Json)) return false;
  if (gotChain.length !== wantChain.length) return false;
  return wantChain.every((c, i) => canonical(pick(gotChain[i], c)) === canonical(c as unknown as Json));
}

/**
 * Bunny Shield custom WAF rules of the Shield zone `shieldZoneId` (Advanced plan or above). A rule
 * is found by its name (the description of the desired rule). The rule description holds the
 * neutral rule as JSON; `read` gives it only when the rule at Bunny is the rule that this driver
 * writes for it, so a rule changed in the dashboard shows as a change.
 */
export class BunnyWafDriver extends EdgeBaseDriver<WafSettings> implements WafDriver {
  private readonly api: BunnyApi;
  private rules: CustomRule[] | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'waf', WAF_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'waf');
    this.api.apiKey();
    this.api.need('shieldZoneId');
  }

  private async list(): Promise<CustomRule[]> {
    const zone = encodeURIComponent(this.api.need('shieldZoneId'));
    const res = await this.api.call<{ data?: CustomRule[] | null }>('GET', `/shield/waf/custom-rules/${zone}?page=1&perPage=1000`);
    return res.data ?? [];
  }

  /** The neutral value of a rule at Bunny, or a raw value that differs from every neutral value. */
  private value(rule: CustomRule): Json {
    let stored: unknown;
    try {
      stored = JSON.parse(rule.ruleDescription ?? '');
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      stored = undefined;
    }
    const s = stored as Pick<WafRule, 'action' | 'paths' | 'countries' | 'ips'> | undefined;
    const valid = s !== undefined && s !== null && typeof s === 'object' && s.action in ACTION && [s.paths, s.countries, s.ips].every(Array.isArray);
    if (valid && sameRule(rule.ruleConfiguration, ruleConfiguration(s))) return wafValue(s);
    return { bunnyRule: (rule.ruleConfiguration ?? null) as Json };
  }

  async read(s: WafSettings): Promise<EdgeState> {
    const rules = await this.list();
    this.rules = rules;
    const out: EdgeState = {};
    for (const r of s.rules) {
      const found = rules.find((x) => x.ruleName === r.description);
      if (found !== undefined) out[`rule ${r.description}`] = this.value(found);
    }
    return out;
  }

  async apply(s: WafSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const rules = this.rules ?? (await this.list());
    for (const c of changes) {
      const r = s.rules.find((x) => x.description === keyName(c.key, 'rule'));
      if (r === undefined) continue;
      const body = { ruleName: r.description, ruleDescription: JSON.stringify(wafValue(r)), ruleConfiguration: ruleConfiguration(r) };
      const found = rules.find((x) => x.ruleName === r.description);
      if (found !== undefined) await this.api.call('PUT', `/shield/waf/custom-rule/${found.id}`, body);
      else await this.api.call('POST', '/shield/waf/custom-rule', { shieldZoneId: Number(this.api.need('shieldZoneId')), ...body });
    }
    this.rules = undefined;
  }
}
