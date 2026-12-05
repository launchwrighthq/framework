import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { formatMoney, money, toMajor } from '../../services/money.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from './contract.mts';

/** What the fake answers: a funded account, a low one, a rejected key, an unreadable body, or no answer. */
export type FakeStatusScenario = 'healthy' | 'low' | 'refused' | 'broken' | 'hang';

export const fakeStatusConfig = z.strictObject({
  /** The balance of the healthy account, in major units. */
  balance: z.number().default(100),
  currency: z.string().default('USD'),
  minBalance: z.number().default(25),
  scenario: z.enum(['healthy', 'low', 'refused', 'broken', 'hang']).default('healthy'),
});

/** A probe that answers from memory. For tests and for a project without suppliers yet. */
export class FakeStatusProbe extends BaseDriver implements StatusProbe {
  scenario: FakeStatusScenario;
  calls = 0;
  private readonly cfg: z.infer<typeof fakeStatusConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', STATUS_SPEC_VERSION, ['auth', 'balance']);
    this.cfg = fakeStatusConfig.parse(cfg);
    this.scenario = this.cfg.scenario;
  }

  async probe(): Promise<StatusReading> {
    this.calls += 1;
    if (this.scenario === 'hang') return new Promise<StatusReading>(() => undefined);
    if (this.scenario === 'refused') {
      throw new LaunchwrightError('ops.status.auth', 'fake: the supplier rejected the credential (HTTP 401)', {
        context: { supplier: 'fake', status: 401 },
      });
    }
    if (this.scenario === 'broken') {
      throw new LaunchwrightError('ops.status.read', 'fake: unreadable account body (at balance)', { context: { supplier: 'fake' } });
    }
    const balance = money(this.scenario === 'low' ? this.cfg.minBalance / 2 : this.cfg.balance, this.cfg.currency);
    const ok = toMajor(balance) >= this.cfg.minBalance;
    return {
      ok,
      balance,
      detail: ok ? `${formatMoney(balance)} balance` : `${formatMoney(balance)} balance is below the floor of ${this.cfg.minBalance}`,
    };
  }
}
