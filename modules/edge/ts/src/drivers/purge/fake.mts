import { FakeStateDriver } from '../../services/fake.mts';
import type { PurgeDriver, PurgeSettings, PurgeTarget } from './contract.mts';

/** The `purge` fake: keeps each purge in `purged`. */
export class FakePurgeDriver extends FakeStateDriver<PurgeSettings> implements PurgeDriver {
  readonly purged: PurgeTarget[] = [];

  constructor(_cfg: Record<string, unknown> = {}) {
    super('purge');
  }

  async purge(target: PurgeTarget): Promise<void> {
    this.purged.push(target);
  }
}
