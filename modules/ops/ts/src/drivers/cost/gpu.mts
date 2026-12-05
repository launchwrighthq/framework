import type { Db } from '@launchwrighthq/db';
import { BaseDriver, LaunchwrightError, optionalPeer, systemClock, z } from '@launchwrighthq/kernel';
import { and, gt, isNull, lt, or } from 'drizzle-orm';
import { fromMinor } from '../../services/money.mts';
import { midnight, type Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

export const gpuCostConfig = z.strictObject({
  /** The gpu providers to report (`runpod`, `vast`, `local-docker`, ...). All when not set. */
  providers: z.array(z.string().min(1)).min(1).optional(),
});

type GpuSchema = typeof import('@launchwrighthq/gpu/schema');

/** `gpu` is an optional peer of `ops`: the schema loads on the first report. */
async function gpuSchema(): Promise<GpuSchema> {
  const schema = await optionalPeer<GpuSchema>('@launchwrighthq/gpu/schema', () => import('@launchwrighthq/gpu/schema'));
  if (schema === undefined) throw new LaunchwrightError('ops.cost.unavailable', 'the gpu cost source needs @launchwrighthq/gpu; run lw add gpu');
  return schema;
}

/** The cost of `seconds` at an hourly price in minor units, rounded half up, as `launchwright.gpu.cost` does. */
export function costMinor(priceMinorPerHour: number, seconds: number): number {
  return seconds <= 0 ? 0 : Math.floor((priceMinorPerHour * seconds) / 3600 + 0.5);
}

/**
 * The GPU hosts of the `gpu` module, basis `metered`. It gives the `CostLine` of
 * `CostMeter.monthly_summary` (Python): one line per provider, shape and currency, where a host
 * costs its rented hourly price for each second of its span (`created_at` to `released_at`, or now)
 * inside the month. It reads `gpu_hosts` through the Drizzle schema of `@launchwrighthq/gpu/schema`
 * on `DB`.
 *
 * A provider that a billed source also reports (`runpod`, `vast`) counts twice in the totals. Limit
 * `providers` to the ones with no billed source, or report them from one source only.
 */
export class GpuCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof gpuCostConfig>;

  constructor(
    cfg: Record<string, unknown>,
    private readonly db: Db,
    private readonly now: () => Date = systemClock.date,
  ) {
    super('gpu', COST_SPEC_VERSION, []);
    this.cfg = gpuCostConfig.parse(cfg);
  }

  async lines(period: Period): Promise<CostLine[]> {
    const { gpuHosts } = await gpuSchema();
    const since = midnight(period.start);
    const [y, m] = period.month.split('-').map(Number) as [number, number];
    const until = new Date(Date.UTC(y, m, 1));
    let hosts: Array<typeof gpuHosts.$inferSelect>;
    try {
      hosts = await this.db
        .select()
        .from(gpuHosts)
        .where(and(lt(gpuHosts.createdAt, until), or(isNull(gpuHosts.releasedAt), gt(gpuHosts.releasedAt, since))));
    } catch (cause) {
      throw new LaunchwrightError('ops.cost.read', 'cannot read the gpu hosts', { cause, context: { source: this.name } });
    }
    const now = this.now();
    const keep = this.cfg.providers;
    const sums = new Map<string, { provider: string; shape: string; currency: string; seconds: number; minor: number }>();
    for (const h of hosts) {
      if (keep && !keep.includes(h.provider)) continue;
      const end = h.releasedAt ?? now;
      const from = Math.max(h.createdAt.getTime(), since.getTime());
      const to = Math.min(end.getTime(), until.getTime());
      const seconds = Math.max(0, (to - from) / 1000);
      if (seconds <= 0) continue;
      const key = `${h.provider}\u0000${h.shape}\u0000${h.currency}`;
      const s = sums.get(key) ?? { provider: h.provider, shape: h.shape, currency: h.currency, seconds: 0, minor: 0 };
      s.seconds += seconds;
      s.minor += costMinor(h.priceMinor, seconds);
      sums.set(key, s);
    }
    return [...sums.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, s]) => ({
        supplier: s.provider,
        item: `gpu ${s.shape}, ${(Math.round((s.seconds / 60) * 100) / 100).toFixed(2)} machine-minutes`,
        amount: fromMinor(s.minor, s.currency),
        period: period.month,
        basis: 'metered' as const,
      }));
  }
}
