import { FakeStateDriver } from '../../services/fake.mts';
import type { CustomHostnamesDriver, CustomHostnamesSettings, HostnameStatus } from './contract.mts';

/** The `customHostnames` fake: a hostname gets its certificate at once. */
export class FakeCustomHostnamesDriver extends FakeStateDriver<CustomHostnamesSettings> implements CustomHostnamesDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('customHostnames');
  }

  async status(hostname: string): Promise<HostnameStatus> {
    const exists = this.state.has(`hostname ${hostname}`);
    return { hostname, exists, certificate: exists ? 'issued' : 'none' };
  }
}
