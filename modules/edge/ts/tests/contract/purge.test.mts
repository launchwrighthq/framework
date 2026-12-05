// The purge contract on every purge driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { purgeContract, FakePurgeDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(purgeContract, () => new FakePurgeDriver());
runContract(purgeContract, replayDriver('cloudflare', cloudflareDrivers, 'purge'));
runContract(purgeContract, replayDriver('fastly', fastlyDrivers, 'purge'));
runContract(purgeContract, replayDriver('bunny', bunnyDrivers, 'purge'));
