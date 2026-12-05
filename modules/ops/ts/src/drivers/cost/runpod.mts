import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { mergeLines } from '../../services/lines.mts';
import { money } from '../../services/money.mts';
import type { Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

export const runpodCostConfig = z.strictObject({
  apiKey: z.string().min(1),
  url: z.url().default('https://api.runpod.io/v2'),
});

const records = z.object({
  records: z.array(z.object({ totalAmount: z.number(), startTime: z.string(), podId: z.string().nullish(), serverlessId: z.string().nullish() })),
});

/** The billing routes, the item label and the field that names what a row bills. */
const ROUTES = [
  ['pods', 'pod', 'podId'],
  ['serverless', 'endpoint', 'serverlessId'],
] as const;

/**
 * RunPod: `GET /billing/pods` and `GET /billing/serverless` of REST v2 per month, basis `billed`,
 * one line per pod or serverless endpoint id. A billing row names only an id; a deleted pod keeps
 * its id. RunPod bills no data moved in or out. Network volumes and Public Endpoints (v2
 * `/billing/endpoints`) are not in this source.
 */
export class RunpodCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof runpodCostConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('runpod', COST_SPEC_VERSION, []);
    this.cfg = runpodCostConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async lines(period: Period): Promise<CostLine[]> {
    const window = `bucketSize=month&startTime=${period.start}T00:00:00Z&endTime=${period.end}T00:00:00Z`;
    const out: CostLine[] = [];
    for (const [route, label, field] of ROUTES) {
      const { body } = await requestJson(this.fetchFn, 'cost', 'runpod', {
        url: `${this.cfg.url}/billing/${route}?${window}`,
        headers: { authorization: `Bearer ${this.cfg.apiKey}` },
      });
      for (const row of readBody(records, body, 'cost', 'runpod', `${route} billing`).records) {
        const day = new Date(row.startTime).toISOString().slice(0, 10);
        if (day < period.start || day >= period.end) continue;
        out.push({ supplier: 'runpod', item: `${label} ${row[field] ?? 'unknown'}`, amount: money(row.totalAmount, 'USD'), period: period.month, basis: 'billed' });
      }
    }
    return mergeLines(out);
  }
}
