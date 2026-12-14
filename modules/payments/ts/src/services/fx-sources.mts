import { BootError, CLOCK, type Container, type DriverFactory, Manager } from '@launchwrighthq/kernel';
import { BinanceFxSource } from '../drivers/fx/binance.mts';
import { CoingeckoFxSource } from '../drivers/fx/coingecko.mts';
import type { FxSource } from '../drivers/fx/contract.mts';
import { FakeFxSource } from '../drivers/fx/fake.mts';
import { FrankfurterFxSource } from '../drivers/fx/frankfurter.mts';
import { OpenErApiFxSource } from '../drivers/fx/open-er-api.mts';

export interface FxSourcesConfig {
  /** The fx drivers in the order they are asked. */
  sources: string[];
  drivers: Record<string, Record<string, unknown>>;
}

/**
 * The fx drivers. Config `payments.fx.sources` and `payments.fx.drivers.<name>`. A project adds a
 * source with `extend(name, factory)` in its provider's `register()`.
 */
export class FxSourceManager extends Manager<FxSource> {
  protected readonly kind = 'payments.fx';
  protected readonly drivers: Record<string, DriverFactory<FxSource>> = {
    frankfurter: (cfg) => new FrankfurterFxSource(cfg),
    'open-er-api': (cfg) => new OpenErApiFxSource(cfg),
    coingecko: (cfg, c) => new CoingeckoFxSource(cfg, { clock: c.get(CLOCK) }),
    binance: (cfg, c) => new BinanceFxSource(cfg, { clock: c.get(CLOCK) }),
    fake: (cfg, c) => new FakeFxSource(cfg, { clock: c.get(CLOCK) }),
  };
  readonly order: readonly string[];

  constructor(cfg: FxSourcesConfig, container: Container) {
    const drivers = { ...Object.fromEntries(cfg.sources.map((name) => [name, {}])), ...cfg.drivers };
    super({ default: cfg.sources[0] ?? 'fake', drivers }, container);
    this.order = [...cfg.sources];
  }

  /** The sources in config order, each with its config name. */
  sources(): Array<{ name: string; source: FxSource }> {
    return this.order.map((name) => ({ name, source: this.driver(name) }));
  }

  /** Builds each configured source and refuses a bad one at boot. Does nothing without sources. */
  override checkDrivers(): void {
    if (this.order.length === 0) return;
    try {
      super.checkDrivers();
    } catch (err) {
      // The base names the first source `payments.fx.default`, a key that this config does not have.
      if (!(err instanceof BootError) || err.context.key !== `${this.kind}.default`) throw err;
      const key = `${this.kind}.sources`;
      throw new BootError(err.code, `Boot failed in module "${this.kind}": key "${key}" starts with "${this.order[0]}", which fails its check (${err.message})`, {
        cause: err,
        context: { ...err.context, key },
      });
    }
  }
}
