import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { type WafAction, WAF_SPEC_VERSION, type WafDriver, type WafRule, type WafSettings, wafValue } from './contract.mts';

interface RuleWire {
  id?: string;
  description?: string;
  expression: string;
  action: string;
  enabled?: boolean;
}

const ACTIONS: Record<WafAction, string> = { block: 'block', challenge: 'managed_challenge', log: 'log' };

/** The Cloudflare Rules language expression of a neutral rule. */
export function cloudflareExpression(r: Pick<WafRule, 'paths' | 'countries' | 'ips'>): string {
  const parts: string[] = [];
  if (r.paths.length > 0) parts.push(`(${[...r.paths].sort().map((p) => `starts_with(http.request.uri.path, ${JSON.stringify(p)})`).join(' or ')})`);
  if (r.countries.length > 0) parts.push(`(ip.src.country in {${[...r.countries].sort().map((c) => JSON.stringify(c)).join(' ')}})`);
  if (r.ips.length > 0) parts.push(`(ip.src in {${[...r.ips].sort().join(' ')}})`);
  return parts.join(' and ');
}

/**
 * WAF custom rules of the zone (`zoneId`): the entry point ruleset of the phase
 * `http_request_firewall_custom`. The description is the key of a rule. A rule that the desired
 * state does not name stays as it is.
 */
export class CloudflareWafDriver extends EdgeBaseDriver<WafSettings> implements WafDriver {
  private readonly api: CloudflareApi;
  private current: RuleWire[] = [];

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'waf', WAF_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'waf');
    this.api.zone();
  }

  private path(): string {
    return `/zones/${this.api.zone()}/rulesets/phases/http_request_firewall_custom/entrypoint`;
  }

  async read(s: WafSettings): Promise<EdgeState> {
    const ruleset = await this.api.call<{ rules?: RuleWire[] } | undefined>('GET', this.path(), undefined, { allow: [404] });
    this.current = ruleset?.rules ?? [];
    const out: EdgeState = {};
    for (const want of s.rules) {
      const got = this.current.find((r) => r.description === want.description);
      if (got === undefined) continue;
      const same = got.expression === cloudflareExpression(want) && got.action === ACTIONS[want.action] && got.enabled !== false;
      out[`rule ${want.description}`] = same ? wafValue(want) : { action: got.action, expression: got.expression, enabled: got.enabled !== false };
    }
    return out;
  }

  async apply(s: WafSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const managed = new Set(s.rules.map((r) => r.description));
    const keep = this.current.filter((r) => r.description === undefined || !managed.has(r.description));
    const rules = [
      ...keep,
      ...s.rules.map((r) => {
        const id = this.current.find((c) => c.description === r.description)?.id;
        return { ...(id !== undefined ? { id } : {}), description: r.description, expression: cloudflareExpression(r), action: ACTIONS[r.action], enabled: true };
      }),
    ];
    await this.api.call('PUT', this.path(), { rules });
  }
}
