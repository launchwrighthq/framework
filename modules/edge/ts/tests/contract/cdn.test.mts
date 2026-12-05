// The cdn contract on every cdn driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { cdnContract, FakeCdnDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(cdnContract, () => new FakeCdnDriver());
runContract(cdnContract, replayDriver('cloudflare', cloudflareDrivers, 'cdn'));
runContract(cdnContract, replayDriver('fastly', fastlyDrivers, 'cdn'));
runContract(cdnContract, replayDriver('bunny', bunnyDrivers, 'cdn'));
