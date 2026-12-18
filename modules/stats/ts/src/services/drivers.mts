// The stats driver manager: the drivers of `stats.driver` and `stats.drivers`.
import { APP, BootError, CLOCK, CONFIG, type Container, type DriverFactory, LaunchwrightError, Manager, messageOf, token } from '@launchwrighthq/kernel';
import type { StatsDriver } from '../drivers/stats/contract.mts';
import { FakeStatsDriver } from '../drivers/stats/fake.mts';
import { PostgresStatsDriver } from '../drivers/stats/postgres.mts';
import type { StatsConfig } from '../config.mts';

/** A boot failure that names the module, the key and the env file, as the kernel managers word it. */
function refused(code: string, key: string, envFile: string, reason: string, cause?: unknown): BootError {
  return new BootError(code, `Boot failed in module "stats": key "${key}" ${reason}. Check ${envFile}.`, {
    ...(cause === undefined ? {} : { cause }),
    context: { module: 'stats', key, envFile },
  });
}

/** The stats driver manager. A project adds a driver with `app.get(STATS_DRIVERS).extend(name, factory)`. */
export const STATS_DRIVERS = token<StatsDriverManager>('stats.drivers');

export class StatsDriverManager extends Manager<StatsDriver> {
  protected readonly kind = 'stats';
  protected readonly drivers: Record<string, DriverFactory<StatsDriver>> = {
    postgres: (cfg) => new PostgresStatsDriver(cfg),
    fake: (cfg, c) => new FakeStatsDriver(cfg, c.has(CLOCK) ? { clock: c.get(CLOCK) } : {}),
  };

  constructor(cfg: Pick<StatsConfig, 'driver' | 'drivers'>, container: Container) {
    super({ default: cfg.driver, drivers: cfg.drivers }, container);
  }

  /** The config key to fix for driver `name`: its entry in `stats.drivers`, else `stats.driver` for the default. */
  keyOf(name: string): string {
    return name === this.config.default && !Object.hasOwn(this.config.drivers, name) ? 'stats.driver' : `stats.drivers.${name}`;
  }

  /** The named driver, or the default driver. Throws `stats.driver.unknown` for a name without a factory. */
  override driver(name?: string): StatsDriver {
    const n = name ?? this.config.default;
    try {
      return super.driver(n);
    } catch (cause) {
      if (!(cause instanceof LaunchwrightError) || cause.code !== 'kernel.driver.unknown') throw cause;
      const key = this.keyOf(n);
      throw new LaunchwrightError('stats.driver.unknown', `Key "${key}" names stats driver "${n}", which is not known. ${messageOf(cause)}`, {
        cause,
        context: { key, driver: n },
      });
    }
  }

  /**
   * Builds the default driver and every driver of `stats.drivers`. Throws a BootError that names
   * the key and the env file. In a deployed environment, refuses `fake` with `kernel.driver.local`.
   */
  override checkDrivers(): void {
    const envFile = this.container.has(CONFIG) ? this.container.get(CONFIG).envFile : '.env';
    const app = this.container.has(APP) ? this.container.get(APP) : undefined;
    for (const n of new Set([this.config.default, ...Object.keys(this.config.drivers)])) {
      const key = this.keyOf(n);
      let built: StatsDriver;
      try {
        built = this.driver(n);
      } catch (cause) {
        const code = cause instanceof LaunchwrightError ? cause.code : 'kernel.driver.config';
        throw refused(code, key, envFile, `cannot build stats driver "${n}" (${messageOf(cause)})`, cause);
      }
      const factory = this.factoryName(n);
      if (app !== undefined && !app.allowsDriver(this.kind, factory, { replicaLocal: built.allowsReplicaLocal === true })) {
        const reason = `selects driver "${factory}", which is for local and test runs only, in the deployed environment "${app.config.env ?? ''}". Choose a real driver, or add "stats.${factory}" to kernel.allowLocalDrivers`;
        throw refused('kernel.driver.local', key, envFile, reason);
      }
    }
  }
}
