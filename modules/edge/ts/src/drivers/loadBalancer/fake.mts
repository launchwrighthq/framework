import { FakeStateDriver } from '../../services/fake.mts';
import type { LoadBalancerDriver, LoadBalancerSettings } from './contract.mts';

/** The `loadBalancer` fake: pools in memory. */
export class FakeLoadBalancerDriver extends FakeStateDriver<LoadBalancerSettings> implements LoadBalancerDriver {
  constructor(_cfg: Record<string, unknown> = {}) {
    super('loadBalancer');
  }
}
