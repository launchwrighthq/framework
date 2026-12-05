import { FakeStateDriver } from '../../services/fake.mts';
import type { ZoneConfigDriver, ZoneConfigSettings } from './contract.mts';

/** The `zoneConfig` fake: settings in memory. */
export class FakeZoneConfigDriver extends FakeStateDriver<ZoneConfigSettings> implements ZoneConfigDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('zoneConfig');
  }
}
