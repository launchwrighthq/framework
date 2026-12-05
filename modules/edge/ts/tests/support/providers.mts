// The recorded configs of the real edge providers and their drivers on recorded exchanges.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sizing } from '@launchwrighthq/http';
import { FastlyObjectStoreDriver } from '../../src/drivers/objectStore/fastly.mts';
import type { Capability } from '../../src/services/capabilities.mts';
import type { EdgeDriver } from '../../src/services/driver.mts';
import { replayMake } from '../../src/testing/index.mts';

/** A fixed sizing for an edge app in a test, so the app never reads the cgroup of the host. */
export const SIZING: Sizing = { source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 64 };

/** The edge app of the build tests and its segment file. */
export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), 'app');

/** The fixtures/ folder of the module. */
export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'fixtures');

/** The recorded exchanges of one provider and capability: `fixtures/replay/<provider>/<capability>.json`. */
export function recorded(provider: string, capability: string): string {
  return join(FIXTURES, 'replay', provider, `${capability}.json`);
}

/** The Cloudflare config of the fixtures. The token is a test value. */
export const CLOUDFLARE = {
  apiToken: 'test-cloudflare-token',
  accountId: '01a7362d577a6c3019a474fd6f485823',
  zoneId: '023e105f4ecef8ad9ca31a8372d0c353',
  signingKey: 'test-signing-key-0123456789abcdef0123',
  namespaceId: '0f2ac74b498b48028cb68387c421e279',
};

/** The Fastly config of the fixtures. The token and the keys are test values. */
export const FASTLY = {
  apiToken: 'test-fastly-token',
  serviceId: 'SU1Z0isxPaozGVKXdv0eY',
  storeId: '7Qmz8ckuDbLpsfTwBx3Vv4',
  workspaceId: 'lw7fP4cXwZq2yNbA0sVt9H',
  signingKey: 'test-signing-key-0123456789abcdef0123',
  objectStorageAccessKeyId: 'FOSAKIDEXAMPLE0001',
  objectStorageSecretAccessKey: 'fos-test-secret-key-0123456789',
  objectStorageRegion: 'us-east-1',
};

/** The Bunny config of the fixtures. The keys are test values. */
export const BUNNY = {
  apiKey: 'test-bunny-key',
  pullZoneId: 1234567,
  dnsZoneId: 98765,
  loadBalancerId: 4242,
  shieldZoneId: 31337,
  securityKey: 'test-security-key-0000',
  videoLibraryId: 112233,
  videoApiKey: 'test-video-key',
  videoCdnHost: 'vz-test-112233.b-cdn.net',
};

type Factories = Partial<Record<Capability, (config: never, deps: { fetch: typeof fetch }) => unknown>>;

/** The configs of the fixtures, by provider. */
const CONFIGS = { cloudflare: CLOUDFLARE, fastly: FASTLY, bunny: BUNNY };

/**
 * The driver of `capability` from a provider's driver table (`cloudflareDrivers`,
 * `fastlyDrivers`, `bunnyDrivers`) with the config of the fixtures, on its recorded exchanges.
 */
export function replayDriver<D>(provider: keyof typeof CONFIGS, drivers: Factories, capability: Capability): () => D {
  const factory = drivers[capability];
  if (factory === undefined) throw new Error(`${provider} has no ${capability} driver`);
  return replayMake(recorded(provider, capability), (fetchFn) => factory(CONFIGS[provider] as never, { fetch: fetchFn }) as EdgeDriver<never> as D);
}

/** The Fastly object store driver with a fixed clock, so its SigV4 signatures match the recording. */
export function fastlyObjectStore(): () => FastlyObjectStoreDriver {
  return replayMake(recorded('fastly', 'objectStore'), (fetchFn) => new FastlyObjectStoreDriver(FASTLY, { fetch: fetchFn }, { now: () => new Date('2026-11-11T10:00:00Z') }));
}
