// The images contract on every images driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { imagesContract, FakeImagesDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(imagesContract, () => new FakeImagesDriver());
runContract(imagesContract, replayDriver('cloudflare', cloudflareDrivers, 'images'));
runContract(imagesContract, replayDriver('fastly', fastlyDrivers, 'images'));
runContract(imagesContract, replayDriver('bunny', bunnyDrivers, 'images'));
