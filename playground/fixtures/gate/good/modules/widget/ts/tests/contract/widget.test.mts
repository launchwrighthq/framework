import { runContract } from '@launchwrighthq/kernel/testing';
import { widgetContract } from '../../src/drivers/widget/contract.mts';
import { FakeWidgetDriver } from '../../src/drivers/widget/fake.mts';

runContract(widgetContract, () => new FakeWidgetDriver());
