import { runContract } from '@launchwrighthq/kernel/testing';
import { widgetContract } from '../../../../../../good/modules/widget/ts/src/drivers/widget/contract.mts';
import { FakeWidgetDriver } from '../../../../../../good/modules/widget/ts/src/drivers/widget/fake.mts';
import { BrokenWidgetDriver } from '../../src/drivers/widget/broken.mts';

runContract(widgetContract, () => new FakeWidgetDriver());
runContract(widgetContract, () => new BrokenWidgetDriver());
