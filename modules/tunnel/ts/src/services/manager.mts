import { type Container, type DriverFactory, LaunchwrightError, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import { CaddyTailscaleTunnelDriver } from '../drivers/tunnel/caddy-tailscale.mts';
import { CloudflaredTunnelDriver } from '../drivers/tunnel/cloudflared.mts';
import type { TunnelDriver } from '../drivers/tunnel/contract.mts';
import { FakeTunnelDriver } from '../drivers/tunnel/fake.mts';
import { NgrokTunnelDriver } from '../drivers/tunnel/ngrok.mts';
import { TailscaleTunnelDriver } from '../drivers/tunnel/tailscale.mts';
import type { ReadinessConfig, ToolDriverDeps } from './readiness.mts';

/**
 * The tunnel drivers. `driver()` gives the default from config `tunnel.default`. Section key
 * `tunnel.readiness` goes to each tool driver whose own config has no `readiness`.
 */
export class TunnelManager extends Manager<TunnelDriver> {
  protected readonly kind = 'tunnel';
  protected readonly drivers: Record<string, DriverFactory<TunnelDriver>> = {
    cloudflared: (cfg) => new CloudflaredTunnelDriver(this.withReadiness(cfg), this.deps),
    ngrok: (cfg) => new NgrokTunnelDriver(this.withReadiness(cfg), this.deps),
    tailscale: (cfg) => new TailscaleTunnelDriver(this.withReadiness(cfg), this.deps),
    'caddy-tailscale': (cfg) => new CaddyTailscaleTunnelDriver(this.withReadiness(cfg), this.deps),
    fake: (cfg) => new FakeTunnelDriver(cfg),
  };
  private readonly used = new Set<TunnelDriver>();

  constructor(
    config: ManagerConfig & { readiness?: ReadinessConfig | undefined },
    container: Container,
    private readonly deps: ToolDriverDeps = {},
  ) {
    super(config, container);
  }

  private withReadiness(cfg: Record<string, unknown>): Record<string, unknown> {
    const section = (this.config as { readiness?: ReadinessConfig }).readiness;
    return section === undefined || cfg.readiness !== undefined ? cfg : { ...cfg, readiness: section };
  }

  override driver(name?: string): TunnelDriver {
    const d = super.driver(name);
    this.used.add(d);
    return d;
  }

  /** Closes every tunnel of every driver that this manager gave out. */
  async closeAll(): Promise<void> {
    const results = await Promise.allSettled([...this.used].map((d) => d.closeAll()));
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    if (failed.length > 0) {
      throw new LaunchwrightError('tunnel.close', `Cannot close the tunnels of ${failed.length} driver(s).`, {
        cause: failed.length === 1 ? failed[0] : new AggregateError(failed),
      });
    }
  }
}
