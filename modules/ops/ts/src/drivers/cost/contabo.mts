import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { contaboAuthConfig, contaboInstances } from '../../services/contabo.mts';
import { type FetchLike, globalFetch, type HttpOptions } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { daysInMonth, overlapMs, type Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

export const contaboCostConfig = contaboAuthConfig.extend({
  /**
   * The monthly price of each product id, before VAT. No Contabo route carries a price, so the
   * project states it. An instance whose product has no price here cannot be priced.
   */
  prices: z.record(z.string(), z.number().nonnegative()),
  currency: z.string().default('EUR'),
  /** Only instances whose display name starts with this prefix count. One account can serve several projects. */
  namePrefix: z.string().optional(),
});

const DAY_MS = 86_400_000;

/**
 * Contabo: each instance in `GET /compute/instances` at its product's price from config, basis
 * `plan`, over the days it stood in the period (from `createdDate` to `cancelDate`).
 */
export class ContaboCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof contaboCostConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('contabo', COST_SPEC_VERSION, []);
    this.cfg = contaboCostConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async lines(period: Period): Promise<CostLine[]> {
    const out: CostLine[] = [];
    const days = daysInMonth(period.month);
    for (const i of await contaboInstances(this.fetchFn, 'cost', this.cfg)) {
      const name = i.displayName || i.name;
      if (this.cfg.namePrefix && !name.startsWith(this.cfg.namePrefix)) continue;
      const monthly = this.cfg.prices[i.productId];
      if (monthly === undefined) {
        throw new LaunchwrightError('ops.cost.price', `contabo: ${name} is product ${i.productId}, which has no price in config`, {
          context: { supplier: 'contabo', item: name, productId: i.productId },
        });
      }
      const from = i.createdDate ? new Date(i.createdDate) : new Date(0);
      const stood = overlapMs(period, from, i.cancelDate ? new Date(i.cancelDate) : undefined) / DAY_MS;
      if (stood <= 0) continue;
      out.push({ supplier: 'contabo', item: `${name} (${i.productId})`, amount: money((monthly * stood) / days, this.cfg.currency), period: period.month, basis: 'plan' });
    }
    return out;
  }
}
