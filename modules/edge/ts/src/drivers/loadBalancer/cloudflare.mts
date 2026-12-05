import { CloudflareApi } from '../../services/cloudflare-api.mts';
import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { LOAD_BALANCER_SPEC_VERSION, type LoadBalancerDriver, type LoadBalancerSettings, poolValue } from './contract.mts';

interface PoolWire {
  id: string;
  name: string;
  origins: Array<{ name: string; address: string; weight?: number; enabled?: boolean }>;
  monitor?: string | null;
}

/**
 * Cloudflare Load Balancing: a pool of the account with an HTTPS monitor. Cloudflare weights are
 * 0 to 1; the neutral weight 0 to 100 is divided by 100. The load balancer hostname that uses the
 * pool is outside this driver.
 */
export class CloudflareLoadBalancerDriver extends EdgeBaseDriver<LoadBalancerSettings> implements LoadBalancerDriver {
  private readonly api: CloudflareApi;
  private readonly pools = new Map<string, PoolWire>();

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('cloudflare', 'loadBalancer', LOAD_BALANCER_SPEC_VERSION);
    this.api = new CloudflareApi(cfg, deps.fetch, 'loadBalancer');
    this.api.account();
  }

  private base(): string {
    return `/accounts/${this.api.account()}/load_balancers`;
  }

  async read(s: LoadBalancerSettings): Promise<EdgeState> {
    const pool = (await this.api.call<PoolWire[]>('GET', `${this.base()}/pools`)).find((p) => p.name === s.name);
    if (pool === undefined) return {};
    this.pools.set(s.name, pool);
    let path: string | null = null;
    if (pool.monitor) path = (await this.api.call<{ path?: string }>('GET', `${this.base()}/monitors/${encodeURIComponent(pool.monitor)}`)).path ?? null;
    const origins = pool.origins.map((o) => ({ name: o.name, address: o.address, weight: Math.round((o.weight ?? 1) * 100) }));
    return { [`pool ${s.name}`]: poolValue(origins, path) };
  }

  async apply(s: LoadBalancerSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const existing = this.pools.get(s.name);
    let monitor: string | null = null;
    if (s.healthCheck !== undefined) {
      const body = { type: 'https', method: 'GET', path: s.healthCheck.path, expected_codes: '2xx', description: `lw ${s.name}` };
      if (existing?.monitor) {
        await this.api.call('PUT', `${this.base()}/monitors/${encodeURIComponent(existing.monitor)}`, body);
        monitor = existing.monitor;
      } else {
        monitor = (await this.api.call<{ id: string }>('POST', `${this.base()}/monitors`, body)).id;
      }
    }
    const pool = {
      name: s.name,
      origins: s.origins.map((o) => ({ name: o.name, address: o.address, weight: o.weight / 100, enabled: true })),
      ...(monitor !== null ? { monitor } : {}),
    };
    if (existing !== undefined) await this.api.call('PUT', `${this.base()}/pools/${encodeURIComponent(existing.id)}`, pool);
    else await this.api.call('POST', `${this.base()}/pools`, pool);
  }
}
