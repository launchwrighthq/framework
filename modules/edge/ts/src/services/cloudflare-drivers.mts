// The Cloudflare drivers, by capability. Cloudflare has every capability.
import { CloudflareCdnDriver } from '../drivers/cdn/cloudflare.mts';
import { CloudflareComputeDriver } from '../drivers/compute/cloudflare.mts';
import { CloudflareCustomHostnamesDriver } from '../drivers/customHostnames/cloudflare.mts';
import { CloudflareDnsDriver } from '../drivers/dns/cloudflare.mts';
import { CloudflareImagesDriver } from '../drivers/images/cloudflare.mts';
import { CloudflareKvDriver } from '../drivers/kv/cloudflare.mts';
import { CloudflareLoadBalancerDriver } from '../drivers/loadBalancer/cloudflare.mts';
import { CloudflareObjectStoreDriver } from '../drivers/objectStore/cloudflare.mts';
import { CloudflarePurgeDriver } from '../drivers/purge/cloudflare.mts';
import { CloudflareSignedUrlDriver } from '../drivers/signedUrl/cloudflare.mts';
import { CloudflareVideoDriver } from '../drivers/video/cloudflare.mts';
import { CloudflareWafDriver } from '../drivers/waf/cloudflare.mts';
import { CloudflareZoneConfigDriver } from '../drivers/zoneConfig/cloudflare.mts';
import { CloudflareStaticSiteDriver } from '../drivers/staticSite/cloudflare.mts';
import type { ProviderDrivers } from './registry.mts';

/** The driver keys that the `options` of a stack file may set for Cloudflare. */
export const cloudflareOptionKeys = ['zoneId', 'accountId', 'namespaceId'] as const;

export const cloudflareDrivers: ProviderDrivers = {
  cdn: (cfg, deps) => new CloudflareCdnDriver(cfg, deps),
  signedUrl: (cfg, deps) => new CloudflareSignedUrlDriver(cfg, deps),
  purge: (cfg, deps) => new CloudflarePurgeDriver(cfg, deps),
  compute: (cfg, deps) => new CloudflareComputeDriver(cfg, deps),
  kv: (cfg, deps) => new CloudflareKvDriver(cfg, deps),
  objectStore: (cfg, deps) => new CloudflareObjectStoreDriver(cfg, deps),
  dns: (cfg, deps) => new CloudflareDnsDriver(cfg, deps),
  customHostnames: (cfg, deps) => new CloudflareCustomHostnamesDriver(cfg, deps),
  loadBalancer: (cfg, deps) => new CloudflareLoadBalancerDriver(cfg, deps),
  waf: (cfg, deps) => new CloudflareWafDriver(cfg, deps),
  images: (cfg, deps) => new CloudflareImagesDriver(cfg, deps),
  video: (cfg, deps) => new CloudflareVideoDriver(cfg, deps),
  zoneConfig: (cfg, deps) => new CloudflareZoneConfigDriver(cfg, deps),
  staticSite: (cfg, deps) => new CloudflareStaticSiteDriver(cfg, deps),
};
