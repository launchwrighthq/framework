import { FakeStateDriver } from '../../services/fake.mts';
import type { DnsDriver, DnsSettings } from './contract.mts';

/** The `dns` fake: records in memory. */
export class FakeDnsDriver extends FakeStateDriver<DnsSettings> implements DnsDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('dns');
  }
}
