import { FakeStateDriver } from '../../services/fake.mts';
import { type CdnDriver, type CdnSettings, publicUrl } from './contract.mts';

/** The `cdn` fake: hosts in memory. */
export class FakeCdnDriver extends FakeStateDriver<CdnSettings> implements CdnDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('cdn');
  }

  publicUrl(settings: CdnSettings, key: string): string {
    return publicUrl(settings.host, key);
  }
}
