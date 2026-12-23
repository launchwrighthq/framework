import { CatalogueProductDriver } from './catalogue.mts';
import type { StorefrontProduct } from './contract.mts';

export class FakeProductDriver extends CatalogueProductDriver {
  constructor(config: { catalogue?: readonly StorefrontProduct[] } = {}) {
    super(config, 'fake');
  }
}
