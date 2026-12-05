import { GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import { BaseDriver, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type AwsOptions, awsCostConfig, type CostExplorerLike, costExplorer, sendCost } from '../../services/aws.mts';
import { formatMoney, money, sumByCurrency, toMajor } from '../../services/money.mts';
import { monthOf, periodOf } from '../../services/period.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

export const awsStatusConfig = awsCostConfig.and(
  z.object({
    /** The month budget in USD. With it, the reading carries a quota and is not ok at the budget. */
    monthlyBudget: z.number().positive().optional(),
  }),
);

/**
 * AWS: the month-to-date unblended cost from Cost Explorer (`GetCostAndUsage`). AWS bills after
 * the month, so there is no balance. With `monthlyBudget` the probe reads the spend as a quota
 * of that budget.
 */
export class AwsStatusProbe extends BaseDriver implements StatusProbe {
  private readonly cfg: z.infer<typeof awsStatusConfig>;
  private readonly client: CostExplorerLike;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, opts: AwsOptions = {}) {
    const parsed = awsStatusConfig.parse(cfg);
    super('aws', STATUS_SPEC_VERSION, parsed.monthlyBudget === undefined ? ['auth'] : ['auth', 'quota']);
    this.cfg = parsed;
    this.client = opts.client ?? costExplorer(parsed);
    this.now = opts.now ?? systemClock.date;
  }

  async probe(): Promise<StatusReading> {
    const p = periodOf(monthOf(this.now()), this.now());
    const out = await sendCost(
      this.client,
      'status',
      new GetCostAndUsageCommand({ TimePeriod: { Start: p.start, End: p.end }, Granularity: 'MONTHLY', Metrics: ['UnblendedCost'] }),
    );
    const totals = (out.ResultsByTime ?? []).map((r) => r.Total?.UnblendedCost);
    if (totals.length === 0 || totals.some((t) => t?.Amount === undefined || !t.Unit)) {
      throw new LaunchwrightError('ops.status.read', 'aws: Cost Explorer answered no UnblendedCost total', { context: { supplier: 'aws' } });
    }
    const [spend] = sumByCurrency(totals.map((t) => money(t?.Amount as string, t?.Unit as string)));
    if (!spend) throw new LaunchwrightError('ops.status.read', 'aws: Cost Explorer answered no total', { context: { supplier: 'aws' } });
    const head = `${formatMoney(spend)} month to date`;
    if (this.cfg.monthlyBudget === undefined) return { ok: true, detail: head };
    const used = toMajor(spend);
    const ok = used < this.cfg.monthlyBudget;
    return {
      ok,
      quota: { used, limit: this.cfg.monthlyBudget, unit: spend.currency },
      detail: ok ? `${head} of a ${this.cfg.monthlyBudget} budget` : `${head}, at or over the ${this.cfg.monthlyBudget} budget`,
    };
  }
}
