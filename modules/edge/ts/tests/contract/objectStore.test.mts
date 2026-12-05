// The objectStore contract on every objectStore driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { objectStoreContract, FakeObjectStoreDriver } from '../../src/testing/index.mts';
import { fastlyObjectStore, replayDriver } from '../support/providers.mts';

runContract(objectStoreContract, () => new FakeObjectStoreDriver());
runContract(objectStoreContract, replayDriver('cloudflare', cloudflareDrivers, 'objectStore'));
runContract(objectStoreContract, fastlyObjectStore());
runContract(objectStoreContract, replayDriver('bunny', bunnyDrivers, 'objectStore'));
