import { BaseDriver } from '@launchwrighthq/kernel';
import { WIDGET_SPEC_VERSION, type WidgetDriver } from './contract.mts';

/** The fake widget driver: a counter in memory. It passes the contract. */
export class FakeWidgetDriver extends BaseDriver implements WidgetDriver {
  private total = 0;

  constructor() {
    super('fake', WIDGET_SPEC_VERSION, []);
  }

  async add(by: number): Promise<number> {
    this.total += by;
    return this.total;
  }
}
