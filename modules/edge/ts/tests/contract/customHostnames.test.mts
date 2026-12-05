// The customHostnames contract on every customHostnames driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { customHostnamesContract, FakeCustomHostnamesDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(customHostnamesContract, () => new FakeCustomHostnamesDriver());
runContract(customHostnamesContract, replayDriver('cloudflare', cloudflareDrivers, 'customHostnames'));
runContract(customHostnamesContract, replayDriver('fastly', fastlyDrivers, 'customHostnames'));
runContract(customHostnamesContract, replayDriver('bunny', bunnyDrivers, 'customHostnames'));
