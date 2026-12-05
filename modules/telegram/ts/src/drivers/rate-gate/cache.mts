// Slots in the `cache` module, counted with `incr` in fixed windows, so every process on one Redis
// shares them. A window holds at most `limit` slots. A cache outage gives a slot (the sender then
// meets Telegram's own 429 and pauses), and the cache module logs the outage.
import type { CacheManager } from '@launchwrighthq/cache';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import { RATE_GATE_SPEC_VERSION, type RateGate } from './contract.mts';

export const cacheRateGateConfig = z.strictObject({
  /** The cache driver. Default: the cache module's default. */
  store: z.string().min(1).optional(),
  prefix: z.string().default('telegram:rg:'),
});

export class CacheRateGate extends BaseDriver implements RateGate {
  private readonly cfg: z.infer<typeof cacheRateGateConfig>;
  private readonly now: () => number;

  constructor(
    cfg: Record<string, unknown>,
    private readonly cache: () => CacheManager,
    deps: { now?: () => number } = {},
  ) {
    const parsed = cacheRateGateConfig.parse(cfg);
    super('cache', RATE_GATE_SPEC_VERSION, ['shared']);
    this.cfg = parsed;
    this.now = deps.now ?? Date.now;
  }

  private driver() {
    return this.cache().driver(this.cfg.store);
  }

  async take(key: string, limit: number, windowMs: number): Promise<number> {
    const now = this.now();
    const pause = await this.paused(key);
    if (pause > 0) return pause;
    const window = Math.floor(now / windowMs);
    const count = await this.driver().incr(`${this.cfg.prefix}${key}:${window}`, 1, windowMs * 2);
    if (count === null || count <= limit) return 0;
    return Math.max(1, (window + 1) * windowMs - now);
  }

  async paused(key: string): Promise<number> {
    const until = (await this.driver().get(`${this.cfg.prefix}pause:${key}`)) as number | undefined;
    return typeof until === 'number' ? Math.max(0, until - this.now()) : 0;
  }

  async pause(key: string, untilMs: number): Promise<void> {
    const pauseKey = `${this.cfg.prefix}pause:${key}`;
    const current = (await this.driver().get(pauseKey)) as number | undefined;
    if (typeof current === 'number' && current >= untilMs) return;
    const ttl = Math.max(1, Math.ceil(untilMs - this.now()) + 1000);
    await this.driver().set(pauseKey, untilMs, ttl);
  }
}
