import { runContract } from '@launchwrighthq/kernel/testing';
import { FakeRasterDriver, ResvgRasterDriver } from '../../src/index.mts';
import { rasterContract } from '../../src/testing/index.mts';

runContract(rasterContract, () => new FakeRasterDriver());
runContract(rasterContract, () => new ResvgRasterDriver());
