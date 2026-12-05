import { FakeStateDriver } from '../../services/fake.mts';
import type { WafDriver, WafSettings } from './contract.mts';

/** The `waf` fake: rules in memory. */
export class FakeWafDriver extends FakeStateDriver<WafSettings> implements WafDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('waf');
  }
}
