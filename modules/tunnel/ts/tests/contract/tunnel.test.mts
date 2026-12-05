import { FakeTunnelDriver } from '../../src/index.mts';
import { tunnelContract } from '../../src/testing/index.mts';
import { runContract } from '@launchwrighthq/kernel/testing';

runContract(tunnelContract, () => new FakeTunnelDriver());
