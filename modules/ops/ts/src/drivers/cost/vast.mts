import { BaseDriver, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { mergeLines } from '../../services/lines.mts';
import { money } from '../../services/money.mts';
import { midnight, type Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

export const vastCostConfig = z.strictObject({
  apiKey: z.string().min(1),
  /** Only rentals whose label starts with this prefix count. One account can serve several projects. */
  labelPrefix: z.string().optional(),
  url: z.url().default('https://console.vast.ai/api/v0'),
});

interface Charge {
  type?: string | null | undefined;
  amount?: number | null | undefined;
  start?: number | null | undefined;
  metadata?: { label?: string | null | undefined } | null | undefined;
  items?: Charge[] | null | undefined;
}
const charge: z.ZodType<Charge> = z.lazy(() =>
  z.object({
    type: z.string().nullish(),
    amount: z.number().nullish(),
    start: z.number().nullish(),
    metadata: z.object({ label: z.string().nullish() }).nullish(),
    items: z.array(charge).nullish(),
  }),
);
const page = z.object({ results: z.array(charge), next_token: z.string().nullish() });

/** A charge's leaf `type` as the line it prints. `bwd` and `bwu` are the data moved in and out. */
const KINDS: Readonly<Record<string, string>> = { gpu: 'gpu', disk: 'disk', bwd: 'download', bwu: 'upload' };

function* leaves(c: Charge): Generator<Charge> {
  if (!c.items?.length) yield c;
  for (const i of c.items ?? []) yield* leaves(i);
}

/**
 * vast.ai: `GET /charges/?format=tree`, every page, basis `billed`. One line per rental label and
 * charge kind (gpu, disk, download, upload). vast stamps a charge when it settles, so a charge
 * counts in the month of its `start`.
 */
export class VastCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof vastCostConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('vast', COST_SPEC_VERSION, []);
    this.cfg = vastCostConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  async lines(period: Period): Promise<CostLine[]> {
    const lo = midnight(period.start).getTime() / 1000;
    const hi = midnight(period.end).getTime() / 1000;
    const filters = encodeURIComponent(JSON.stringify({ day: { gte: lo, lt: hi } }));
    const out: CostLine[] = [];
    let after: string | null | undefined;
    do {
      const { body } = await requestJson(this.fetchFn, 'cost', 'vast', {
        url: `${this.cfg.url}/charges/?select_filters=${filters}&format=tree&limit=100${after ? `&after_token=${encodeURIComponent(after)}` : ''}`,
        headers: { authorization: `Bearer ${this.cfg.apiKey}` },
      });
      const parsed = readBody(page, body, 'cost', 'vast', 'charges');
      for (const c of parsed.results) {
        const label = c.metadata?.label || '(no label)';
        if (this.cfg.labelPrefix && !label.startsWith(this.cfg.labelPrefix)) continue;
        for (const leaf of leaves(c)) {
          if (leaf.start == null || leaf.start < lo || leaf.start >= hi) continue;
          const kind = KINDS[leaf.type ?? ''] ?? leaf.type ?? 'other';
          out.push({ supplier: 'vast', item: `${label} ${kind}`, amount: money(leaf.amount ?? 0, 'USD'), period: period.month, basis: 'billed' });
        }
      }
      after = parsed.next_token;
    } while (after);
    return mergeLines(out);
  }
}
