import { runContract } from '@launchwrighthq/kernel/testing';
import { GooglePixelDriver, MetaCapiPixelDriver, TiktokPixelDriver } from '../../src/index.mts';
import { FakePixelDriver, pixelContract } from '../../src/testing/index.mts';
import { loadFixture, recordedFetch } from '../support/recorded.mts';

runContract(pixelContract, () => new FakePixelDriver());

runContract(pixelContract, () => {
  const fx = loadFixture('meta-capi');
  return new MetaCapiPixelDriver(fx.config, { fetch: recordedFetch(fx).fetch });
});

runContract(pixelContract, () => {
  const fx = loadFixture('google');
  return new GooglePixelDriver(fx.config, { fetch: recordedFetch(fx).fetch });
});

runContract(pixelContract, () => {
  const fx = loadFixture('tiktok');
  return new TiktokPixelDriver(fx.config, { fetch: recordedFetch(fx).fetch });
});
