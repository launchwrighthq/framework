// The AdPixel manager: the drivers of the `analytics.pixels` config, a fan-out send and event id dedupe.
import type { CacheDriver } from '@launchwrighthq/cache';
import { type Container, type DriverFactory, Manager, type ManagerConfig } from '@launchwrighthq/kernel';
import type { AdPixelDriver, PixelEvent, PixelResult } from '../drivers/pixel/contract.mts';
import { FakePixelDriver } from '../drivers/pixel/fake.mts';
import { GooglePixelDriver } from '../drivers/pixel/google.mts';
import { MetaCapiPixelDriver } from '../drivers/pixel/meta-capi.mts';
import { TiktokPixelDriver } from '../drivers/pixel/tiktok.mts';

export interface PixelsConfig extends ManagerConfig {
  dedupeTtlMs: number;
}

export interface PixelManagerDeps {
  /** The cache that remembers the event ids each driver took. Absent: no dedupe. */
  cache?: CacheDriver;
  /** The fetch of the real drivers. Tests give a recorded one. */
  fetch?: typeof fetch;
}

/**
 * The AdPixel drivers. `driver(name?)` gives one driver. `send(event)` sends one event to every
 * driver in `analytics.pixels.drivers`, or to the drivers that `only` names.
 */
export class AdPixelManager extends Manager<AdPixelDriver> {
  /** The kind is the config path, so a boot error names `analytics.pixels.drivers.<name>.<key>`. */
  protected readonly kind = 'analytics.pixels';
  protected readonly drivers: Record<string, DriverFactory<AdPixelDriver>>;

  constructor(
    config: PixelsConfig,
    container: Container,
    private readonly deps: PixelManagerDeps = {},
  ) {
    super(config, container);
    const f = deps.fetch ? { fetch: deps.fetch } : {};
    this.drivers = {
      'meta-capi': (cfg) => new MetaCapiPixelDriver(cfg, f),
      google: (cfg) => new GooglePixelDriver(cfg, f),
      tiktok: (cfg) => new TiktokPixelDriver(cfg, f),
      fake: (cfg) => new FakePixelDriver(cfg),
    };
  }

  /** The driver names of `analytics.pixels.drivers`, in config order. */
  configured(): string[] {
    return Object.keys(this.config.drivers ?? {});
  }

  /**
   * Sends one event to each driver of `only`, or of `configured()`. Every driver prepares the
   * event first, so an event that one driver refuses (`analytics.pixel.invalid`) goes to none.
   * A driver that already took this event id within `dedupeTtlMs` gives `skipped: 'duplicate'`.
   * A failed send is a result with `ok: false`, never an error.
   */
  async send(event: PixelEvent, only?: string[]): Promise<PixelResult[]> {
    const names = only ?? this.configured();
    const drivers = names.map((n) => this.driver(n));
    for (const d of drivers) d.prepare(event);
    return Promise.all(drivers.map((d, i) => this.sendOne(names[i] as string, d, event)));
  }

  private async sendOne(name: string, d: AdPixelDriver, event: PixelEvent): Promise<PixelResult> {
    const cache = this.deps.cache;
    const key = `analytics:pixel:${name}:${event.eventId}`;
    if (cache && (await cache.get<number>(key)) !== undefined) {
      return { driver: d.name, eventId: event.eventId, ok: true, retry: false, status: null, skipped: 'duplicate' };
    }
    const result = await d.send(event);
    if (cache && result.ok) await cache.set(key, 1, (this.config as PixelsConfig).dedupeTtlMs);
    return result;
  }
}
