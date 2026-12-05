// One driver object per profile. Boot builds each, so a bad field fails boot with its key.
import { type App, BootError, type Container, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { ProfileConfig } from '../config.mts';
import type { ProxyProvider } from '../drivers/proxy/contract.mts';
import { DataImpulseProxyProvider } from '../drivers/proxy/dataimpulse.mts';
import { FakeProxyProvider } from '../drivers/proxy/fake.mts';
import { IpRoyalProxyProvider } from '../drivers/proxy/iproyal.mts';
import { MobileProxyProvider } from '../drivers/proxy/mobile.mts';
import { WebshareProxyProvider } from '../drivers/proxy/webshare.mts';

export interface ProfileContext {
  profile: string;
  container: Container | undefined;
  /** The time source of the pool, so a session end follows the pool clock. */
  now: () => Date;
}

/** Builds the driver of one profile from the fields of that profile. */
export type ProfileFactory = (fields: Record<string, unknown>, ctx: ProfileContext) => ProxyProvider;

/** The field that a driver config error names: a zod issue path, or the first unknown key. */
function fieldOf(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof LaunchwrightError && typeof e.context.key === 'string') return e.context.key;
    const issue = (e as { issues?: Array<{ code?: string; path?: PropertyKey[]; keys?: string[] }> }).issues?.[0];
    if (issue?.path) return [...issue.path.map(String), ...(issue.code === 'unrecognized_keys' && issue.keys?.[0] ? [issue.keys[0]] : [])].join('.');
  }
  return undefined;
}

export class ProxyProfiles {
  /** The built-in driver factories. `extend()` adds or replaces one. */
  private readonly drivers: Readonly<Record<string, ProfileFactory>> = {
    webshare: (cfg, { profile, now }) => new WebshareProxyProvider(cfg, { profile, now }),
    dataimpulse: (cfg, { profile, now }) => new DataImpulseProxyProvider(cfg, { profile, now }),
    iproyal: (cfg, { profile, now }) => new IpRoyalProxyProvider(cfg, { profile, now }),
    mobile: (cfg, { profile, now }) => new MobileProxyProvider(cfg, { profile, now }),
    fake: (cfg, { profile, now }) => new FakeProxyProvider(cfg, { profile, now }),
  };
  private readonly factories = new Map(Object.entries(this.drivers));
  private readonly built = new Map<string, ProxyProvider>();

  constructor(
    private readonly profiles: Readonly<Record<string, ProfileConfig>>,
    private readonly container?: Container,
    private readonly now: () => Date = () => systemClock.date(),
  ) {}

  names(): string[] {
    return Object.keys(this.profiles);
  }

  /** The driver kind of a profile. */
  driverOf(profile: string): string {
    return this.config(profile).driver;
  }

  /** Adds or replaces the factory of a driver kind. The built profiles of that kind are dropped. */
  extend(driver: string, factory: ProfileFactory): this {
    this.factories.set(driver, factory);
    for (const name of this.names()) if (this.profiles[name]?.driver === driver) this.built.delete(name);
    return this;
  }

  /**
   * The driver of a profile, built once. Throws `proxy.profile.unknown`, `proxy.driver.unknown`
   * or `proxy.profile.config` with the bad field in `context.key`.
   */
  get(profile: string): ProxyProvider {
    const cached = this.built.get(profile);
    if (cached) return cached;
    const { driver, ...fields } = this.config(profile);
    const factory = this.factories.get(driver);
    if (factory === undefined) {
      throw new LaunchwrightError('proxy.driver.unknown', `Proxy profile "${profile}" names driver "${driver}", which is not known (known: ${[...this.factories.keys()].join(', ')})`, {
        context: { profile, driver, key: 'driver' },
      });
    }
    let built: ProxyProvider;
    try {
      built = factory(fields, { profile, container: this.container, now: this.now });
    } catch (cause) {
      const key = fieldOf(cause);
      throw new LaunchwrightError('proxy.profile.config', `Cannot build proxy profile "${profile}" (driver "${driver}"): ${messageOf(cause)}`, {
        cause,
        context: { profile, driver, ...(key !== undefined ? { key } : {}) },
      });
    }
    this.built.set(profile, built);
    return built;
  }

  /** True for a profile whose driver lists its exits: a sync writes them. */
  isInventory(profile: string): boolean {
    return this.get(profile).supports('inventory');
  }

  /**
   * Builds every profile. Throws BootError with key `proxy.profiles.<name>.<field>`. In a deployed
   * environment, refuses a local driver such as `fake` (see `app.allowsDriver`).
   */
  check(envFile: string, app?: App): void {
    for (const name of this.names()) {
      const base = `proxy.profiles.${name}`;
      try {
        this.get(name);
      } catch (cause) {
        const field = cause instanceof LaunchwrightError && typeof cause.context.key === 'string' ? cause.context.key : undefined;
        const key = field !== undefined ? `${base}.${field}` : base;
        throw new BootError(cause instanceof LaunchwrightError ? cause.code : 'proxy.profile.config', `Boot failed in module "proxy": key "${key}" is missing or invalid (${messageOf(cause)}). Check ${envFile}.`, {
          cause,
          context: { module: 'proxy', key, envFile },
        });
      }
      const driver = this.driverOf(name);
      if (app !== undefined && !app.allowsDriver('proxy', driver)) {
        const key = `${base}.driver`;
        throw new BootError('kernel.driver.local', `Boot failed in module "proxy": key "${key}" selects driver "${driver}", which is for local and test runs only, in the deployed environment "${app.config.env ?? ''}". Check ${envFile}.`, {
          context: { module: 'proxy', key, envFile },
        });
      }
    }
  }

  private config(profile: string): ProfileConfig {
    if (!Object.hasOwn(this.profiles, profile)) {
      throw new LaunchwrightError('proxy.profile.unknown', `No proxy profile named "${profile}" in proxy.profiles`, { context: { profile } });
    }
    return this.profiles[profile] as ProfileConfig;
  }
}
