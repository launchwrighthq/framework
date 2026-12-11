import { BootError, CONFIG, type Container, type DriverFactory, LaunchwrightError, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import { CloudflaredTunnelDriver } from '../drivers/tunnel/cloudflared.mts';
import type { TunnelDriver } from '../drivers/tunnel/contract.mts';
import { FakeTunnelDriver } from '../drivers/tunnel/fake.mts';
import { NgrokTunnelDriver } from '../drivers/tunnel/ngrok.mts';
import { TailscaleTunnelDriver } from '../drivers/tunnel/tailscale.mts';
import type { ReadinessConfig } from './readiness.mts';
import type { ToolDriverDeps } from './tool-deps.mts';

/** The drivers that a release removed, with the upgrade page that replaces each one. */
const REMOVED: Record<string, string> = {
  'caddy-tailscale': 'docs/upgrading/0.17.0.md',
};

/**
 * The tunnel drivers. `driver()` gives the default from config `tunnel.default`. The section keys
 * `tunnel.readiness` and `tunnel.targetHost` go to each tool driver whose own config does not set them.
 */
export class TunnelManager extends Manager<TunnelDriver> {
  protected readonly kind = 'tunnel';
  protected readonly drivers: Record<string, DriverFactory<TunnelDriver>> = {
    cloudflared: (cfg) => new CloudflaredTunnelDriver(this.withSection(cfg), this.deps),
    ngrok: (cfg) => new NgrokTunnelDriver(this.withSection(cfg), this.deps),
    tailscale: (cfg) => new TailscaleTunnelDriver(this.withSection(cfg), this.deps),
    fake: (cfg) => new FakeTunnelDriver(cfg),
  };
  private readonly used = new Set<TunnelDriver>();

  constructor(
    config: ManagerConfig & { readiness?: ReadinessConfig | undefined; targetHost?: string | undefined },
    container: Container,
    private readonly deps: ToolDriverDeps = {},
  ) {
    super(config, container);
  }

  /** `cfg` with each section key that the tool drivers share and `cfg` does not set. */
  private withSection(cfg: Record<string, unknown>): Record<string, unknown> {
    const section = this.config as { readiness?: ReadinessConfig; targetHost?: string };
    const shared = { readiness: section.readiness, targetHost: section.targetHost };
    const missing = Object.entries(shared).filter(([key, value]) => value !== undefined && cfg[key] === undefined);
    return missing.length === 0 ? cfg : { ...cfg, ...Object.fromEntries(missing) };
  }

  /** Throws `tunnel.driver.unknown` with the upgrade page for a driver that a release removed. */
  override driver(name?: string): TunnelDriver {
    const source = this.factoryName(name ?? this.config.default);
    const page = REMOVED[source];
    if (page !== undefined) {
      throw new LaunchwrightError('tunnel.driver.unknown', `The tunnel driver "${source}" is removed. ${page} names the steps that replace it.`, {
        context: { driver: source, upgrade: page },
      });
    }
    const d = super.driver(name);
    this.used.add(d);
    return d;
  }

  /** Fails boot with `tunnel.driver.unknown` and the upgrade page when the config names a removed driver. */
  override checkDrivers(): void {
    const envFile = this.container.has(CONFIG) ? this.container.get(CONFIG).envFile : '.env';
    for (const n of new Set([this.config.default, ...Object.keys(this.config.drivers ?? {})])) {
      const source = this.factoryName(n);
      const page = REMOVED[source];
      if (page === undefined) continue;
      const key = n === this.config.default ? 'tunnel.default' : `tunnel.drivers.${n}`;
      throw new BootError(
        'tunnel.driver.unknown',
        `Boot failed in module "tunnel": key "${key}" names driver "${source}", which is removed. ${page} names the steps that replace it. Check ${envFile}.`,
        { context: { module: 'tunnel', key, envFile, driver: source, upgrade: page } },
      );
    }
    super.checkDrivers();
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
