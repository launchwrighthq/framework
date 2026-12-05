// The staticSite contract on every staticSite driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { FakeStaticSiteDriver, staticSiteContract } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(staticSiteContract, () => new FakeStaticSiteDriver());
runContract(staticSiteContract, replayDriver('cloudflare', cloudflareDrivers, 'staticSite'));
runContract(staticSiteContract, replayDriver('bunny', bunnyDrivers, 'staticSite'));
