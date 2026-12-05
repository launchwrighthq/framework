import { BaseDriver } from '@launchwrighthq/kernel';
import { WIDGET_SPEC_VERSION, type WidgetDriver } from '../../../../../../../good/modules/widget/ts/src/drivers/widget/contract.mts';

/** A deliberately broken widget driver: it forgets the total, so the contract suite fails. */
export class BrokenWidgetDriver extends BaseDriver implements WidgetDriver {
  constructor() {
    super('broken', WIDGET_SPEC_VERSION, []);
  }

  async add(by: number): Promise<number> {
    return by;
  }
}
