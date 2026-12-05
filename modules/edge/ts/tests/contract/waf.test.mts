// The waf contract on every waf driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { wafContract, FakeWafDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(wafContract, () => new FakeWafDriver());
runContract(wafContract, replayDriver('cloudflare', cloudflareDrivers, 'waf'));
runContract(wafContract, replayDriver('fastly', fastlyDrivers, 'waf'));
runContract(wafContract, replayDriver('bunny', bunnyDrivers, 'waf'));
