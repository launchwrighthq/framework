import { type Container, type DriverFactory, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import type { DnsLookup } from '../drivers/dns/contract.mts';
import { AuthoritativeDnsLookup } from '../drivers/dns/authoritative.mts';
import { DohDnsLookup } from '../drivers/dns/doh.mts';
import { FakeDnsLookup } from '../drivers/dns/fake.mts';
import type { TenantResolver } from '../drivers/resolver/contract.mts';
import { FakeTenantResolver } from '../drivers/resolver/fake.mts';
import { HeaderTenantResolver } from '../drivers/resolver/header.mts';
import { HostTenantResolver } from '../drivers/resolver/host.mts';
import { PathTenantResolver } from '../drivers/resolver/path.mts';
import { SingleTenantResolver } from '../drivers/resolver/single.mts';
import { TENANCY_FETCH } from '../tokens.mts';

/**
 * The DNS drivers of the custom domain check. Config `tenancy.dns`, default `doh`. `doh` and
 * `authoritative` take `TENANCY_FETCH` when it is bound.
 */
export class DnsManager extends Manager<DnsLookup> {
  protected readonly kind = 'tenancy.dns';
  protected readonly drivers: Record<string, DriverFactory<DnsLookup>> = {
    doh: (cfg) => new DohDnsLookup(cfg, this.fetchDeps()),
    authoritative: (cfg) => new AuthoritativeDnsLookup(cfg, this.fetchDeps()),
    fake: (cfg) => new FakeDnsLookup(cfg),
  };

  private fetchDeps(): { fetch?: typeof fetch } {
    return this.container.has(TENANCY_FETCH) ? { fetch: this.container.get(TENANCY_FETCH) } : {};
  }
}

/** Config `tenancy.resolve`: the resolvers in the order they run, and the config of each. */
export interface ResolveConfig {
  order: string[];
  drivers: Record<string, Record<string, unknown>>;
}

/**
 * The tenant resolvers. `ordered()` gives them in config order. A project adds a resolver with
 * `extend(name, factory)` in its provider's `register()` and names it in `tenancy.resolve.order`.
 */
export class ResolverManager extends Manager<TenantResolver> {
  protected readonly kind = 'tenancy.resolve';
  protected readonly drivers: Record<string, DriverFactory<TenantResolver>> = {
    host: (cfg) => new HostTenantResolver(cfg),
    header: (cfg) => new HeaderTenantResolver(cfg),
    path: (cfg) => new PathTenantResolver(cfg),
    single: (cfg) => new SingleTenantResolver(cfg),
    fake: (cfg) => new FakeTenantResolver(cfg),
  };
  readonly order: readonly string[];

  constructor(cfg: ResolveConfig, container: Container) {
    // Every resolver in the order gets a config entry, so checkDrivers() builds each one.
    const drivers = Object.fromEntries(cfg.order.map((n) => [n, cfg.drivers[n] ?? {}]));
    const managerConfig: ManagerConfig = { default: cfg.order[0] ?? 'single', drivers };
    super(managerConfig, container);
    this.order = [...cfg.order];
  }

  /** The resolvers in config order. */
  ordered(): TenantResolver[] {
    return this.order.map((n) => this.driver(n));
  }
}
