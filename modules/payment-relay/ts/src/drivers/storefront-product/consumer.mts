import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { ProductDriver } from './catalogue.mts';
import { catalogueSchema, type OfferScope, type ProductDelivery } from './contract.mts';

export class ConsumerProductDriver extends ProductDriver {
  private readonly owners: Set<string>;

  constructor(config: { consumers?: readonly string[] } = {}) {
    super('consumer', 'consumer');
    this.owners = new Set(z.array(z.string().min(1)).parse(config.consumers ?? []));
  }

  private authorize(consumer: string): void {
    if (!this.owners.has(consumer)) throw new LaunchwrightError('payment-relay.consumer.denied', 'This consumer cannot use the store.');
  }

  async offers(scope: OfferScope) {
    this.authorize(scope.consumer);
    return catalogueSchema.parse(scope.registered ?? []);
  }

  override async deliver(input: ProductDelivery, opts: { tx: Db }): Promise<void> {
    this.authorize(input.consumer);
    await super.deliver(input, opts);
  }
}
