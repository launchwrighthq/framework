import { runContract } from '@launchwrighthq/kernel/testing';
import { PostgresStatsDriver } from '../../src/drivers/stats/postgres.mts';
import { FakeStatsDriver, statsContract } from '../../src/testing/index.mts';

runContract(statsContract, () => new FakeStatsDriver());

runContract(statsContract, () => new PostgresStatsDriver());
