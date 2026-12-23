import { type DriverFactory, Manager } from '@launchwrighthq/kernel';
import { CatalogueProductDriver } from '../drivers/storefront-product/catalogue.mts';
import { ConsumerProductDriver } from '../drivers/storefront-product/consumer.mts';
import type { StorefrontProductDriver } from '../drivers/storefront-product/contract.mts';
import { FakeProductDriver } from '../drivers/storefront-product/fake.mts';

export class StorefrontProductManager extends Manager<StorefrontProductDriver> {
  protected readonly kind = 'paymentRelay.products';
  protected readonly drivers: Record<string, DriverFactory<StorefrontProductDriver>> = {
    catalogue: (cfg) => new CatalogueProductDriver(cfg),
    consumer: (cfg) => new ConsumerProductDriver(cfg),
    fake: (cfg) => new FakeProductDriver(cfg),
  };
}
