// The kv contract on every kv driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { kvContract, FakeKvDriver } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(kvContract, () => new FakeKvDriver());
runContract(kvContract, replayDriver('cloudflare', cloudflareDrivers, 'kv'));
runContract(kvContract, replayDriver('fastly', fastlyDrivers, 'kv'));
