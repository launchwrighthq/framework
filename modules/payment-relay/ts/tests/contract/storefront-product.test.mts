import { runContract } from '@launchwrighthq/kernel/testing';
import { CatalogueProductDriver } from '../../src/drivers/storefront-product/catalogue.mts';
import { ConsumerProductDriver } from '../../src/drivers/storefront-product/consumer.mts';
import { FakeProductDriver } from '../../src/drivers/storefront-product/fake.mts';
import { storefrontProductContract } from '../../src/testing/storefront-product.mts';

const product = {
  key: 'sample', title: 'Sample',
  plans: [{ key: 'single', title: 'Single', minor: '450', currency: 'EUR', billing: { kind: 'one_time' as const } }],
};
const consumer = 'sample-owner';
const suite = storefrontProductContract({ consumer, product });

runContract(suite, () => new CatalogueProductDriver({ catalogue: [product] }));
runContract(suite, () => new ConsumerProductDriver({ consumers: [consumer] }));
runContract(suite, () => new FakeProductDriver({ catalogue: [product] }));
