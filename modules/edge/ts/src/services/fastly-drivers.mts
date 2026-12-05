// The Fastly drivers, by capability. Fastly has no primary DNS and no hosted video,
// so `dns` and `video` are absent.
import { FastlyCdnDriver } from '../drivers/cdn/fastly.mts';
import { FastlyComputeDriver } from '../drivers/compute/fastly.mts';
import { FastlyCustomHostnamesDriver } from '../drivers/customHostnames/fastly.mts';
import { FastlyImagesDriver } from '../drivers/images/fastly.mts';
import { FastlyKvDriver } from '../drivers/kv/fastly.mts';
import { FastlyLoadBalancerDriver } from '../drivers/loadBalancer/fastly.mts';
import { FastlyObjectStoreDriver } from '../drivers/objectStore/fastly.mts';
import { FastlyPurgeDriver } from '../drivers/purge/fastly.mts';
import { FastlySignedUrlDriver } from '../drivers/signedUrl/fastly.mts';
import { FastlyWafDriver } from '../drivers/waf/fastly.mts';
import { FastlyZoneConfigDriver } from '../drivers/zoneConfig/fastly.mts';
import type { ProviderDrivers } from './registry.mts';

/** The driver keys that the `options` of a stack file may set for Fastly. */
export const fastlyOptionKeys = ['serviceId', 'storeId', 'workspaceId', 'objectStorageRegion', 'certificateAuthority'] as const;

export const fastlyDrivers: ProviderDrivers = {
  cdn: (cfg, deps) => new FastlyCdnDriver(cfg, deps),
  signedUrl: (cfg, deps) => new FastlySignedUrlDriver(cfg, deps),
  purge: (cfg, deps) => new FastlyPurgeDriver(cfg, deps),
  compute: (cfg, deps) => new FastlyComputeDriver(cfg, deps),
  kv: (cfg, deps) => new FastlyKvDriver(cfg, deps),
  objectStore: (cfg, deps) => new FastlyObjectStoreDriver(cfg, deps),
  customHostnames: (cfg, deps) => new FastlyCustomHostnamesDriver(cfg, deps),
  loadBalancer: (cfg, deps) => new FastlyLoadBalancerDriver(cfg, deps),
  waf: (cfg, deps) => new FastlyWafDriver(cfg, deps),
  images: (cfg, deps) => new FastlyImagesDriver(cfg, deps),
  zoneConfig: (cfg, deps) => new FastlyZoneConfigDriver(cfg, deps),
};
