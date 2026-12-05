// The compute contract on every compute driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { computeContract, FakeComputeDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(computeContract, () => new FakeComputeDriver());
runContract(computeContract, replayDriver('cloudflare', cloudflareDrivers, 'compute'));
runContract(computeContract, replayDriver('fastly', fastlyDrivers, 'compute'));
runContract(computeContract, replayDriver('bunny', bunnyDrivers, 'compute'));
