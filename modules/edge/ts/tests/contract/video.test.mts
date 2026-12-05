// The video contract on every video driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { videoContract, FakeVideoDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(videoContract, () => new FakeVideoDriver());
runContract(videoContract, replayDriver('cloudflare', cloudflareDrivers, 'video'));
runContract(videoContract, replayDriver('bunny', bunnyDrivers, 'video'));
