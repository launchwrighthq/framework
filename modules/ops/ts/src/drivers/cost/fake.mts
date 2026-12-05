import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { money } from '../../services/money.mts';
import type { Period } from '../../services/period.mts';
import { BASES, COST_SPEC_VERSION, type CostLine, type CostSource } from './contract.mts';

/** What the fake answers: its lines, a rejected key, or an unreadable body. */
export type FakeCostScenario = 'healthy' | 'refused' | 'broken';

export const fakeCostConfig = z.strictObject({
  supplier: z.string().min(1).default('fake'),
  lines: z
    .array(z.strictObject({ item: z.string().min(1), amount: z.number(), currency: z.string().default('USD'), basis: z.enum(BASES) }))
    .default([{ item: 'compute', amount: 12.5, currency: 'USD', basis: 'billed' }]),
  scenario: z.enum(['healthy', 'refused', 'broken']).default('healthy'),
});

/** A cost source that answers from config. For tests and for a demo report. */
export class FakeCostSource extends BaseDriver implements CostSource {
  scenario: FakeCostScenario;
  readonly asked: Period[] = [];
  private readonly cfg: z.infer<typeof fakeCostConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', COST_SPEC_VERSION, []);
    this.cfg = fakeCostConfig.parse(cfg);
    this.scenario = this.cfg.scenario;
  }

  async lines(period: Period): Promise<CostLine[]> {
    this.asked.push(period);
    if (this.scenario === 'refused') {
      throw new LaunchwrightError('ops.cost.auth', `${this.cfg.supplier}: the supplier rejected the credential (HTTP 401)`, {
        context: { supplier: this.cfg.supplier, status: 401 },
      });
    }
    if (this.scenario === 'broken') {
      throw new LaunchwrightError('ops.cost.read', `${this.cfg.supplier}: unreadable billing body (at amount)`, { context: { supplier: this.cfg.supplier } });
    }
    return this.cfg.lines.map((l) => ({
      supplier: this.cfg.supplier,
      item: l.item,
      amount: money(l.amount, l.currency),
      period: period.month,
      basis: l.basis,
    }));
  }
}
