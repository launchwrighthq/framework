import { BaseDriver, z } from '@launchwrighthq/kernel';
import { money } from '../../services/money.mts';
import { daysInMonth, midnight, overlapMs, type Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const staticCostConfig = z.strictObject({
  /**
   * Fixed monthly prices of items that no billing API reports: a plan, a support contract, a
   * server at a supplier without an API. `from` and `to` (exclusive) bound the days it stood.
   */
  items: z
    .array(
      z.strictObject({
        supplier: z.string().min(1),
        item: z.string().min(1),
        monthly: z.number().nonnegative(),
        currency: z.string().default('USD'),
        from: day.optional(),
        to: day.optional(),
      }),
    )
    .min(1),
});

const DAY_MS = 86_400_000;

/**
 * Plan prices from config, basis `plan`. An item costs its monthly price times the part of the
 * month it stood: the days from `from` to `to` inside the period, over the days of the month.
 */
export class StaticCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof staticCostConfig>;

  constructor(cfg: Record<string, unknown>) {
    super('static', COST_SPEC_VERSION, []);
    this.cfg = staticCostConfig.parse(cfg);
  }

  async lines(period: Period): Promise<CostLine[]> {
    const days = daysInMonth(period.month);
    return this.cfg.items.flatMap((i) => {
      const stood = overlapMs(period, i.from ? midnight(i.from) : midnight(period.start), i.to ? midnight(i.to) : undefined) / DAY_MS;
      if (stood <= 0) return [];
      return [{ supplier: i.supplier, item: i.item, amount: money((i.monthly * stood) / days, i.currency), period: period.month, basis: 'plan' as const }];
    });
  }
}
