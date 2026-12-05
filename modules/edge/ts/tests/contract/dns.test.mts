// The dns contract on every dns driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { dnsContract, FakeDnsDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(dnsContract, () => new FakeDnsDriver());
runContract(dnsContract, replayDriver('cloudflare', cloudflareDrivers, 'dns'));
runContract(dnsContract, replayDriver('bunny', bunnyDrivers, 'dns'));
