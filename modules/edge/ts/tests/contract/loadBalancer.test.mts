// The loadBalancer contract on every loadBalancer driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { loadBalancerContract, FakeLoadBalancerDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(loadBalancerContract, () => new FakeLoadBalancerDriver());
runContract(loadBalancerContract, replayDriver('cloudflare', cloudflareDrivers, 'loadBalancer'));
runContract(loadBalancerContract, replayDriver('fastly', fastlyDrivers, 'loadBalancer'));
runContract(loadBalancerContract, replayDriver('bunny', bunnyDrivers, 'loadBalancer'));
