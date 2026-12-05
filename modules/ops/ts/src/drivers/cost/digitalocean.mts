import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type FetchLike, globalFetch, type HttpOptions, readBody, requestJson } from '../../services/http.mts';
import { mergeLines } from '../../services/lines.mts';
import { money } from '../../services/money.mts';
import type { Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

export const digitaloceanCostConfig = z.strictObject({
  /** A read-scoped personal access token. */
  token: z.string().min(1),
  url: z.url().default('https://api.digitalocean.com/v2'),
});

const invoiceRef = z.object({ invoice_uuid: z.string(), invoice_period: z.string() });
const invoices = z.object({ invoices: z.array(invoiceRef).nullish(), invoice_preview: invoiceRef.nullish() });
const items = z.object({
  invoice_items: z.array(z.object({ product: z.string(), resource_name: z.string().nullish(), description: z.string().nullish(), amount: z.string() })),
  links: z.object({ pages: z.object({ next: z.string().nullish() }).nullish() }).nullish(),
});

/**
 * DigitalOcean: the invoice whose `invoice_period` is the month, or the running preview for the
 * current month, read item by item from `GET /customers/my/invoices/<uuid>`. Basis `billed`.
 * A month with no invoice and no preview cannot be priced (`ops.cost.price`).
 */
export class DigitaloceanCostSource extends BaseDriver implements CostSource {
  private readonly cfg: z.infer<typeof digitaloceanCostConfig>;
  private readonly fetchFn: FetchLike;

  constructor(cfg: Record<string, unknown>, opts: HttpOptions = {}) {
    super('digitalocean', COST_SPEC_VERSION, []);
    this.cfg = digitaloceanCostConfig.parse(cfg);
    this.fetchFn = opts.fetch ?? globalFetch;
  }

  private async get(url: string): Promise<unknown> {
    return (await requestJson(this.fetchFn, 'cost', 'digitalocean', { url, headers: { authorization: `Bearer ${this.cfg.token}` } })).body;
  }

  async lines(period: Period): Promise<CostLine[]> {
    const list = readBody(invoices, await this.get(`${this.cfg.url}/customers/my/invoices?per_page=100`), 'cost', 'digitalocean', 'invoices');
    const all = [...(list.invoices ?? []), ...(list.invoice_preview ? [list.invoice_preview] : [])];
    const invoice = all.find((i) => i.invoice_period === period.month);
    if (!invoice) {
      throw new LaunchwrightError('ops.cost.price', `digitalocean: no invoice or preview for ${period.month}`, {
        context: { supplier: 'digitalocean', month: period.month },
      });
    }
    const out: CostLine[] = [];
    let next: string | null | undefined = `${this.cfg.url}/customers/my/invoices/${encodeURIComponent(invoice.invoice_uuid)}?per_page=100`;
    while (next) {
      const page: z.infer<typeof items> = readBody(items, await this.get(next), 'cost', 'digitalocean', 'invoice items');
      for (const i of page.invoice_items) {
        const item = `${i.product}: ${i.resource_name || i.description || 'unnamed'}`;
        out.push({ supplier: 'digitalocean', item, amount: money(i.amount, 'USD'), period: period.month, basis: 'billed' });
      }
      next = page.links?.pages?.next;
    }
    return mergeLines(out);
  }
}
