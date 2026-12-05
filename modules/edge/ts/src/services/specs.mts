// The settings schema, the desired state and the driver type of each capability.
import type { z } from '@launchwrighthq/kernel';
import { CDN_SPEC_VERSION, type CdnDriver, cdnSettings, cdnState } from '../drivers/cdn/contract.mts';
import { COMPUTE_SPEC_VERSION, type ComputeDriver, computeSettings, computeState } from '../drivers/compute/contract.mts';
import {
  CUSTOM_HOSTNAMES_SPEC_VERSION,
  type CustomHostnamesDriver,
  customHostnamesSettings,
  customHostnamesState,
} from '../drivers/customHostnames/contract.mts';
import { DNS_SPEC_VERSION, type DnsDriver, dnsSettings, dnsState } from '../drivers/dns/contract.mts';
import { IMAGES_SPEC_VERSION, type ImagesDriver, imagesSettings, imagesState } from '../drivers/images/contract.mts';
import { KV_SPEC_VERSION, type KvDriver, kvSettings, kvState } from '../drivers/kv/contract.mts';
import {
  LOAD_BALANCER_SPEC_VERSION,
  type LoadBalancerDriver,
  loadBalancerSettings,
  loadBalancerState,
} from '../drivers/loadBalancer/contract.mts';
import { OBJECT_STORE_SPEC_VERSION, type ObjectStoreDriver, objectStoreSettings, objectStoreState } from '../drivers/objectStore/contract.mts';
import { PURGE_SPEC_VERSION, type PurgeDriver, purgeSettings, purgeState } from '../drivers/purge/contract.mts';
import { SIGNED_URL_SPEC_VERSION, type SignedUrlDriver, signedUrlSettings, signedUrlState } from '../drivers/signedUrl/contract.mts';
import { VIDEO_SPEC_VERSION, type VideoDriver, videoSettings, videoState } from '../drivers/video/contract.mts';
import { WAF_SPEC_VERSION, type WafDriver, wafSettings, wafState } from '../drivers/waf/contract.mts';
import { ZONE_CONFIG_SPEC_VERSION, type ZoneConfigDriver, zoneConfigSettings, zoneConfigState } from '../drivers/zoneConfig/contract.mts';
import { STATIC_SITE_SPEC_VERSION, type StaticSiteDriver, staticSiteSettings, staticSiteState } from '../drivers/staticSite/contract.mts';
import type { Capability } from './capabilities.mts';
import type { EdgeState } from './state.mts';

/** The driver type of each capability. */
export interface CapabilityDrivers {
  cdn: CdnDriver;
  signedUrl: SignedUrlDriver;
  purge: PurgeDriver;
  compute: ComputeDriver;
  kv: KvDriver;
  objectStore: ObjectStoreDriver;
  dns: DnsDriver;
  customHostnames: CustomHostnamesDriver;
  loadBalancer: LoadBalancerDriver;
  waf: WafDriver;
  images: ImagesDriver;
  video: VideoDriver;
  zoneConfig: ZoneConfigDriver;
  staticSite: StaticSiteDriver;
}

export interface CapabilitySpec {
  specVersion: string;
  /** Validates the settings of the capability's section in `deploy/edge/*.toml`. */
  settings: z.ZodType;
  /** The desired state of valid settings. */
  state(settings: never): EdgeState;
}

export const SPECS: Record<Capability, CapabilitySpec> = {
  cdn: { specVersion: CDN_SPEC_VERSION, settings: cdnSettings, state: cdnState },
  signedUrl: { specVersion: SIGNED_URL_SPEC_VERSION, settings: signedUrlSettings, state: signedUrlState },
  purge: { specVersion: PURGE_SPEC_VERSION, settings: purgeSettings, state: purgeState },
  compute: { specVersion: COMPUTE_SPEC_VERSION, settings: computeSettings, state: computeState },
  kv: { specVersion: KV_SPEC_VERSION, settings: kvSettings, state: kvState },
  objectStore: { specVersion: OBJECT_STORE_SPEC_VERSION, settings: objectStoreSettings, state: objectStoreState },
  dns: { specVersion: DNS_SPEC_VERSION, settings: dnsSettings, state: dnsState },
  customHostnames: { specVersion: CUSTOM_HOSTNAMES_SPEC_VERSION, settings: customHostnamesSettings, state: customHostnamesState },
  loadBalancer: { specVersion: LOAD_BALANCER_SPEC_VERSION, settings: loadBalancerSettings, state: loadBalancerState },
  waf: { specVersion: WAF_SPEC_VERSION, settings: wafSettings, state: wafState },
  images: { specVersion: IMAGES_SPEC_VERSION, settings: imagesSettings, state: imagesState },
  video: { specVersion: VIDEO_SPEC_VERSION, settings: videoSettings, state: videoState },
  zoneConfig: { specVersion: ZONE_CONFIG_SPEC_VERSION, settings: zoneConfigSettings, state: zoneConfigState },
  staticSite: { specVersion: STATIC_SITE_SPEC_VERSION, settings: staticSiteSettings, state: staticSiteState },
};

/** The desired state of parsed settings of a capability. */
export function desiredState(capability: Capability, settings: unknown): EdgeState {
  return SPECS[capability].state(settings as never);
}
