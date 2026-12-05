// The `fake` provider: one in-memory driver per capability.
import { FakeCdnDriver } from '../drivers/cdn/fake.mts';
import { FakeComputeDriver } from '../drivers/compute/fake.mts';
import { FakeCustomHostnamesDriver } from '../drivers/customHostnames/fake.mts';
import { FakeDnsDriver } from '../drivers/dns/fake.mts';
import { FakeImagesDriver } from '../drivers/images/fake.mts';
import { FakeKvDriver } from '../drivers/kv/fake.mts';
import { FakeLoadBalancerDriver } from '../drivers/loadBalancer/fake.mts';
import { FakeObjectStoreDriver } from '../drivers/objectStore/fake.mts';
import { FakePurgeDriver } from '../drivers/purge/fake.mts';
import { FakeSignedUrlDriver } from '../drivers/signedUrl/fake.mts';
import { FakeVideoDriver } from '../drivers/video/fake.mts';
import { FakeWafDriver } from '../drivers/waf/fake.mts';
import { FakeZoneConfigDriver } from '../drivers/zoneConfig/fake.mts';
import { FakeStaticSiteDriver } from '../drivers/staticSite/fake.mts';
import type { ProviderDrivers } from './registry.mts';

export const fakeDrivers: ProviderDrivers = {
  cdn: (cfg) => new FakeCdnDriver(cfg),
  signedUrl: (cfg) => new FakeSignedUrlDriver(cfg),
  purge: (cfg) => new FakePurgeDriver(cfg),
  compute: (cfg) => new FakeComputeDriver(cfg),
  kv: (cfg) => new FakeKvDriver(cfg),
  objectStore: (cfg) => new FakeObjectStoreDriver(cfg),
  dns: (cfg) => new FakeDnsDriver(cfg),
  customHostnames: (cfg) => new FakeCustomHostnamesDriver(cfg),
  loadBalancer: (cfg) => new FakeLoadBalancerDriver(cfg),
  waf: (cfg) => new FakeWafDriver(cfg),
  images: (cfg) => new FakeImagesDriver(cfg),
  video: (cfg) => new FakeVideoDriver(cfg),
  zoneConfig: (cfg) => new FakeZoneConfigDriver(cfg),
  staticSite: (cfg) => new FakeStaticSiteDriver(cfg),
};
