// The signedUrl contract on every signedUrl driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { signedUrlContract, FakeSignedUrlDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(signedUrlContract, () => new FakeSignedUrlDriver());
runContract(signedUrlContract, replayDriver('cloudflare', cloudflareDrivers, 'signedUrl'));
runContract(signedUrlContract, replayDriver('fastly', fastlyDrivers, 'signedUrl'));
runContract(signedUrlContract, replayDriver('bunny', bunnyDrivers, 'signedUrl'));
