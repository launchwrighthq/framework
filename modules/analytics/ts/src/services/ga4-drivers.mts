// The ga4 driver manager: the drivers of `analytics.ga4.default` and `analytics.ga4.drivers`.
import { type Container, type DriverFactory, Manager } from '@launchwrighthq/kernel';
import type { Ga4Driver } from '../drivers/ga4/contract.mts';
import { FakeGa4Driver } from '../drivers/ga4/fake.mts';
import { MeasurementProtocolGa4Driver } from '../drivers/ga4/measurement-protocol.mts';
import type { Ga4Config } from '../ga4/config.mts';

export interface Ga4DriverDeps {
  /** The fetch of the real driver. Tests give a recorded one. */
  fetch?: typeof fetch;
}

/**
 * The ga4 drivers. `measurement-protocol` takes `endpoint` and `timeoutMs` of `analytics.ga4`
 * unless its own driver config sets them.
 */
export class Ga4DriverManager extends Manager<Ga4Driver> {
  /** The kind is the config path, so a boot error names `analytics.ga4.drivers.<name>.<key>`. */
  protected readonly kind = 'analytics.ga4';
  protected readonly drivers: Record<string, DriverFactory<Ga4Driver>>;

  constructor(cfg: Pick<Ga4Config, 'default' | 'drivers' | 'endpoint' | 'timeoutMs'>, container: Container, deps: Ga4DriverDeps = {}) {
    super({ default: cfg.default, drivers: cfg.drivers }, container);
    const f = deps.fetch ? { fetch: deps.fetch } : {};
    this.drivers = {
      'measurement-protocol': (c) => new MeasurementProtocolGa4Driver({ endpoint: cfg.endpoint, timeoutMs: cfg.timeoutMs, ...c }, f),
      fake: (c) => new FakeGa4Driver(c),
    };
  }

  /** `apiSecret` of the config of driver `name` (default: the default driver), the secret of tag `default`. */
  defaultSecret(name?: string): string | undefined {
    const secret = this.config.drivers?.[name ?? this.config.default]?.apiSecret;
    return typeof secret === 'string' && secret !== '' ? secret : undefined;
  }
}
