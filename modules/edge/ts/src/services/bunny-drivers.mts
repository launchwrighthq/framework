// The Bunny drivers, by capability. Bunny has no KV store, so `kv` is absent.
import { BunnyCdnDriver } from '../drivers/cdn/bunny.mts';
import { BunnyComputeDriver } from '../drivers/compute/bunny.mts';
import { BunnyCustomHostnamesDriver } from '../drivers/customHostnames/bunny.mts';
import { BunnyDnsDriver } from '../drivers/dns/bunny.mts';
import { BunnyImagesDriver } from '../drivers/images/bunny.mts';
import { BunnyLoadBalancerDriver } from '../drivers/loadBalancer/bunny.mts';
import { BunnyObjectStoreDriver } from '../drivers/objectStore/bunny.mts';
import { BunnyPurgeDriver } from '../drivers/purge/bunny.mts';
import { BunnySignedUrlDriver } from '../drivers/signedUrl/bunny.mts';
import { BunnyVideoDriver } from '../drivers/video/bunny.mts';
import { BunnyWafDriver } from '../drivers/waf/bunny.mts';
import { BunnyZoneConfigDriver } from '../drivers/zoneConfig/bunny.mts';
import { BunnyStaticSiteDriver } from '../drivers/staticSite/bunny.mts';
import type { ProviderDrivers } from './registry.mts';

/** The driver keys that the `options` of a stack file may set for Bunny. */
export const bunnyOptionKeys = ['pullZoneId', 'dnsZoneId', 'loadBalancerId', 'shieldZoneId', 'videoLibraryId', 'storageRegion'] as const;

export const bunnyDrivers: ProviderDrivers = {
  cdn: (cfg, deps) => new BunnyCdnDriver(cfg, deps),
  signedUrl: (cfg, deps) => new BunnySignedUrlDriver(cfg, deps),
  purge: (cfg, deps) => new BunnyPurgeDriver(cfg, deps),
  compute: (cfg, deps) => new BunnyComputeDriver(cfg, deps),
  objectStore: (cfg, deps) => new BunnyObjectStoreDriver(cfg, deps),
  dns: (cfg, deps) => new BunnyDnsDriver(cfg, deps),
  customHostnames: (cfg, deps) => new BunnyCustomHostnamesDriver(cfg, deps),
  loadBalancer: (cfg, deps) => new BunnyLoadBalancerDriver(cfg, deps),
  waf: (cfg, deps) => new BunnyWafDriver(cfg, deps),
  images: (cfg, deps) => new BunnyImagesDriver(cfg, deps),
  video: (cfg, deps) => new BunnyVideoDriver(cfg, deps),
  zoneConfig: (cfg, deps) => new BunnyZoneConfigDriver(cfg, deps),
  staticSite: (cfg, deps) => new BunnyStaticSiteDriver(cfg, deps),
};
