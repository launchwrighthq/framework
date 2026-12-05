// The zoneConfig contract on every zoneConfig driver: the fake, and each provider on recorded exchanges.
import { runContract } from '@launchwrighthq/kernel/testing';
import { bunnyDrivers } from '../../src/services/bunny-drivers.mts';
import { cloudflareDrivers } from '../../src/services/cloudflare-drivers.mts';
import { fastlyDrivers } from '../../src/services/fastly-drivers.mts';
import { FakeZoneConfigDriver, zoneConfigContract } from '../../src/testing/index.mts';
import { replayDriver } from '../support/providers.mts';

runContract(zoneConfigContract({ settings: { always_use_https: 'on', min_tls_version: '1.2' } }), () => new FakeZoneConfigDriver());
runContract(zoneConfigContract({ settings: { always_use_https: 'on', min_tls_version: '1.2' } }), replayDriver('cloudflare', cloudflareDrivers, 'zoneConfig'));
runContract(zoneConfigContract({ settings: { 'general.default_ttl': 86400, 'general.stale_if_error': true } }), replayDriver('fastly', fastlyDrivers, 'zoneConfig'));
runContract(zoneConfigContract({ settings: { CacheControlMaxAgeOverride: 3600 } }), replayDriver('bunny', bunnyDrivers, 'zoneConfig'));
