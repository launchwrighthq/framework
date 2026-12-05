import { BunnyApi, originHost } from '../../services/bunny-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { LOAD_BALANCER_SPEC_VERSION, type LbOrigin, type LoadBalancerDriver, type LoadBalancerSettings, poolValue } from './contract.mts';

interface Origin {
  Id: number;
  Name: string;
  Weight: number;
  Enabled?: boolean;
  OriginType?: number;
  StandardOrigin?: { OriginUrl?: string | null } | null;
}

interface OriginGroup {
  Id: number;
  Name: string;
  Origins?: Origin[] | null;
  HealthCheckSettings?: { Enabled?: boolean | null; Path?: string | null } | null;
}

/** `OriginLoadBalancingMethod` 1 is Weighted Random; `OriginType` 0 is a Standard origin. */
const WEIGHTED_RANDOM = 1;
const STANDARD_ORIGIN = 0;

/**
 * The Bunny CDN Load Balancer of the config (`loadBalancerId`). A pool is an origin group of the
 * same name; each origin is a Standard origin at `https://<address>`. Origins in the group that the
 * desired state does not name are deleted, because the group belongs to this pool. The pull zone
 * that uses the load balancer is set in the Bunny dashboard or with `zoneConfig`.
 */
export class BunnyLoadBalancerDriver extends EdgeBaseDriver<LoadBalancerSettings> implements LoadBalancerDriver {
  private readonly api: BunnyApi;
  private group: OriginGroup | undefined;

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('bunny', 'loadBalancer', LOAD_BALANCER_SPEC_VERSION);
    this.api = new BunnyApi(cfg, deps.fetch, 'loadBalancer');
    this.api.apiKey();
    this.api.need('loadBalancerId');
  }

  private lbPath(): string {
    return `/loadbalancer/${encodeURIComponent(this.api.need('loadBalancerId'))}`;
  }

  async read(s: LoadBalancerSettings): Promise<EdgeState> {
    const lb = await this.api.call<{ OriginGroups?: OriginGroup[] | null }>('GET', this.lbPath());
    const group = (lb.OriginGroups ?? []).find((g) => g.Name === s.name);
    this.group = group;
    if (group === undefined) return {};
    const origins: LbOrigin[] = (group.Origins ?? []).map((o) => ({ name: o.Name, address: originHost(o.StandardOrigin?.OriginUrl) ?? '', weight: o.Weight }));
    const health = group.HealthCheckSettings?.Enabled === true ? (group.HealthCheckSettings.Path ?? null) : null;
    return { [`pool ${s.name}`]: poolValue(origins, health) };
  }

  async apply(s: LoadBalancerSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const body = {
      Name: s.name,
      Enabled: true,
      OriginLoadBalancingMethod: WEIGHTED_RANDOM,
      HealthCheckSettings: s.healthCheck ? { Enabled: true, Path: s.healthCheck.path } : { Enabled: false },
    };
    const existing = this.group;
    const group = existing
      ? await this.api.call<OriginGroup>('POST', `${this.lbPath()}/origingroup/${existing.Id}`, body)
      : await this.api.call<OriginGroup>('POST', `${this.lbPath()}/origingroup`, body);
    const current = existing?.Origins ?? [];
    for (const o of s.origins) {
      const originBody = { Name: o.name, Weight: o.weight, Enabled: true, OriginType: STANDARD_ORIGIN, StandardOrigin: { OriginUrl: `https://${o.address}`, VerifySsl: true } };
      const found = current.find((c) => c.Name === o.name);
      const path = `${this.lbPath()}/origingroup/${group.Id}/origin${found ? `/${found.Id}` : ''}`;
      await this.api.call('POST', path, originBody);
    }
    for (const stray of current.filter((c) => !s.origins.some((o) => o.name === c.Name))) {
      await this.api.call('DELETE', `${this.lbPath()}/origingroup/${group.Id}/origin/${stray.Id}`);
    }
    this.group = undefined;
  }
}
