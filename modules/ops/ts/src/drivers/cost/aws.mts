import { GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import { BaseDriver, LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { type AwsOptions, type CostExplorerLike, costExplorer, sendCost } from '../../services/aws.mts';
import { awsCostSourceConfig } from '../../services/aws-config.mts';
import { mergeLines } from '../../services/lines.mts';
import { money } from '../../services/money.mts';
import type { Period } from '../../services/period.mts';
import { COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

/**
 * AWS: Cost Explorer `GetCostAndUsage`, unblended cost by service, basis `billed`. Cost Explorer
 * pages with `NextPageToken`; the source reads every page.
 */
export class AwsCostSource extends BaseDriver implements CostSource {
  private readonly client: CostExplorerLike;

  constructor(cfg: Record<string, unknown>, opts: AwsOptions = {}) {
    super('aws', COST_SPEC_VERSION, []);
    const parsed: z.infer<typeof awsCostSourceConfig> = awsCostSourceConfig.parse(cfg);
    this.client = opts.client ?? costExplorer(parsed);
  }

  async lines(period: Period): Promise<CostLine[]> {
    const out: CostLine[] = [];
    let token: string | undefined;
    do {
      const page = await sendCost(
        this.client,
        'cost',
        new GetCostAndUsageCommand({
          TimePeriod: { Start: period.start, End: period.end },
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
          ...(token ? { NextPageToken: token } : {}),
        }),
      );
      if (!page.ResultsByTime) throw new LaunchwrightError('ops.cost.read', 'aws: Cost Explorer answered no ResultsByTime', { context: { supplier: 'aws' } });
      for (const r of page.ResultsByTime) {
        for (const g of r.Groups ?? []) {
          const cost = g.Metrics?.UnblendedCost;
          if (cost?.Amount === undefined || !cost.Unit) {
            throw new LaunchwrightError('ops.cost.read', 'aws: a Cost Explorer group has no UnblendedCost', { context: { supplier: 'aws' } });
          }
          out.push({ supplier: 'aws', item: g.Keys?.join(' ') || 'unnamed service', amount: money(cost.Amount, cost.Unit), period: period.month, basis: 'billed' });
        }
      }
      token = page.NextPageToken;
    } while (token);
    return mergeLines(out);
  }
}
