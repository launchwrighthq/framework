import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { money } from '../../services/money.mts';
import { overlapMs, type Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

export const hetznerCostConfig = z.strictObject({
  token: z.string().min(1),
  /** The currency of the project's prices. */
  currency: z.string().default('EUR'),
  url: z.url().default('https://api.hetzner.cloud/v1'),
});

const price = z.object({ location: z.string(), price_hourly: z.object({ net: z.string() }), price_monthly: z.object({ net: z.string() }) });
const page = z.object({
  servers: z.array(
    z.object({
      name: z.string(),
      created: z.string(),
      server_type: z.object({ name: z.string(), prices: z.array(price) }),
      datacenter: z.object({ location: z.object({ name: z.string() }) }),
    }),
  ),
  meta: z.object({ pagination: z.object({ next_page: z.number().nullish() }) }).optional(),
});

const HOUR_MS = 3_600_000;

/**
 * Hetzner Cloud: each server in `GET /servers` at its type's net price for its location, basis
 * `plan`. Hetzner bills each started hour up to the monthly price, so a line is the hours the
 * server stood in the period times the hourly price, capped at the monthly price. The API lists
 * no deleted server, so a server deleted in the month is not in the report.
 */
export class HetznerCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof hetznerCostConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('hetzner', COST_SPEC_VERSION, []);
    this.cfg = hetznerCostConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async lines(period: Period): Promise<CostLine[]> {
    const out: CostLine[] = [];
    for (let n: number | null | undefined = 1; n; ) {
      const { body } = await requestJson(this.fetchFn, 'cost', 'hetzner', {
        url: `${this.cfg.url}/servers?page=${n}&per_page=50`,
        headers: { authorization: `Bearer ${this.cfg.token}` },
      });
      const parsed = readBody(page, body, 'cost', 'hetzner', 'servers');
      for (const s of parsed.servers) {
        const location = s.datacenter.location.name;
        const p = s.server_type.prices.find((x) => x.location === location);
        if (!p) {
          throw new LaunchwrightError('ops.cost.price', `hetzner: no price for ${s.server_type.name} in ${location}`, {
            context: { supplier: 'hetzner', item: s.name },
          });
        }
        const hours = Math.ceil(overlapMs(period, new Date(s.created), undefined) / HOUR_MS);
        if (hours === 0) continue;
        const cost = Math.min(hours * Number(p.price_hourly.net), Number(p.price_monthly.net));
        out.push({ supplier: 'hetzner', item: `${s.name} (${s.server_type.name}, ${location})`, amount: money(cost, this.cfg.currency), period: period.month, basis: 'plan' });
      }
      n = parsed.meta?.pagination.next_page;
    }
    return out;
  }
}
