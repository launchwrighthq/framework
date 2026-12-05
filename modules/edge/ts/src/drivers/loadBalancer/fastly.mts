import { EdgeBaseDriver, type EdgeDeps } from '../../services/driver.mts';
import { FastlyApi } from '../../services/fastly-api.mts';
import type { EdgeChange, EdgeState } from '../../services/state.mts';
import { LOAD_BALANCER_SPEC_VERSION, type LbOrigin, type LoadBalancerDriver, type LoadBalancerSettings, poolValue } from './contract.mts';

interface DirectorWire {
  name: string;
  backends: string[];
}

interface BackendWire {
  name: string;
  address: string;
  weight: number;
}

interface HealthcheckWire {
  name: string;
  path: string;
}

/** The director type `random`: Fastly picks a healthy backend by weight. */
const DIRECTOR_RANDOM = 1;

/**
 * Fastly load balancing: a director of type `random` with one TLS backend per origin
 * (`<pool>-<origin>`), and an optional health check (`<pool>`) on every backend. The service is
 * `serviceId`. Each write clones the active version and activates the clone.
 */
export class FastlyLoadBalancerDriver extends EdgeBaseDriver<LoadBalancerSettings> implements LoadBalancerDriver {
  private readonly api: FastlyApi;
  private seen: { director: DirectorWire | undefined; backends: Set<string>; healthcheck: boolean } = {
    director: undefined,
    backends: new Set(),
    healthcheck: false,
  };

  constructor(cfg: Record<string, unknown>, deps: EdgeDeps) {
    super('fastly', 'loadBalancer', LOAD_BALANCER_SPEC_VERSION);
    this.api = new FastlyApi(cfg, deps.fetch, 'loadBalancer');
    this.api.service();
  }

  async read(s: LoadBalancerSettings): Promise<EdgeState> {
    const v = this.api.versionPath(await this.api.activeVersion());
    const name = encodeURIComponent(s.name);
    const director = await this.api.call<DirectorWire | undefined>('GET', `${v}/director/${name}`, { allow: [404] });
    const backends = await this.api.call<BackendWire[]>('GET', `${v}/backend`);
    const health = await this.api.call<HealthcheckWire | undefined>('GET', `${v}/healthcheck/${name}`, { allow: [404] });
    this.seen = { director, backends: new Set(backends.map((b) => b.name)), healthcheck: health !== undefined };
    if (director === undefined) return {};
    const prefix = `${s.name}-`;
    const origins: LbOrigin[] = backends
      .filter((b) => director.backends.includes(b.name))
      .map((b) => ({ name: b.name.startsWith(prefix) ? b.name.slice(prefix.length) : b.name, address: b.address, weight: b.weight }));
    return { [`pool ${s.name}`]: poolValue(origins, health?.path ?? null) };
  }

  async apply(s: LoadBalancerSettings, changes: readonly EdgeChange[]): Promise<void> {
    if (changes.length === 0) return;
    const { director, backends, healthcheck } = this.seen;
    await this.api.editVersion(async (n) => {
      const v = this.api.versionPath(n);
      const name = encodeURIComponent(s.name);
      if (s.healthCheck !== undefined) {
        const form = { name: s.name, path: s.healthCheck.path, method: 'HEAD', host: s.origins[0]?.address ?? '', expected_response: 200 };
        if (healthcheck) await this.api.call('PUT', `${v}/healthcheck/${name}`, { form });
        else await this.api.call('POST', `${v}/healthcheck`, { form });
      }
      for (const o of s.origins) {
        const backend = `${s.name}-${o.name}`;
        const form = {
          name: backend,
          address: o.address,
          port: 443,
          use_ssl: true,
          weight: o.weight,
          ...(s.healthCheck !== undefined ? { healthcheck: s.name } : {}),
        };
        if (backends.has(backend)) await this.api.call('PUT', `${v}/backend/${encodeURIComponent(backend)}`, { form });
        else await this.api.call('POST', `${v}/backend`, { form });
      }
      const form = { name: s.name, type: DIRECTOR_RANDOM, quorum: 50, retries: 3 };
      if (director !== undefined) await this.api.call('PUT', `${v}/director/${name}`, { form });
      else await this.api.call('POST', `${v}/director`, { form });
      for (const o of s.origins) {
        const backend = `${s.name}-${o.name}`;
        if (director?.backends.includes(backend)) continue;
        await this.api.call('POST', `${v}/director/${name}/backend/${encodeURIComponent(backend)}`);
      }
    });
  }
}
