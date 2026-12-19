import { type App, APP, BootError, createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { statsConfig } from '../../../src/config.mts';
import { FakeStatsDriver } from '../../../src/drivers/stats/fake.mts';
import { PostgresStatsDriver } from '../../../src/drivers/stats/postgres.mts';
import { StatsDriverManager } from '../../../src/services/drivers.mts';

const manager = (stats: Record<string, unknown> = {}, container = createContainer()) => new StatsDriverManager(statsConfig.parse(stats), container);

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe('StatsDriverManager', () => {
  it('builds the postgres driver by default and the fake driver by name', () => {
    const m = manager();
    expect(m.driver()).toBeInstanceOf(PostgresStatsDriver);
    expect(m.driver('fake')).toBeInstanceOf(FakeStatsDriver);
    expect(m.driver('fake')).toBe(m.driver('fake'));
  });

  it('builds a named entry from the factory that its driver key picks', () => {
    expect(manager({ driver: 'memory', drivers: { memory: { driver: 'fake' } } }).driver()).toBeInstanceOf(FakeStatsDriver);
  });

  it('refuses an unknown name with stats.driver.unknown and the key that names it', () => {
    const m = manager({ driver: 'nope' });
    expect(thrown(() => m.driver())).toMatchObject({ code: 'stats.driver.unknown', context: { key: 'stats.driver', driver: 'nope' } });
    expect(thrown(() => m.driver('other'))).toMatchObject({ code: 'stats.driver.unknown', context: { key: 'stats.drivers.other', driver: 'other' } });
  });

  it('fails the boot check with the key of a bad driver config', () => {
    const err = thrown(() => manager({ drivers: { postgres: { host: 'x' } } }).checkDrivers());
    expect(err).toBeInstanceOf(BootError);
    expect(err).toMatchObject({ context: { module: 'stats', key: 'stats.drivers.postgres', envFile: '.env' } });
  });

  it('refuses the fake driver in a deployed environment', () => {
    const container = createContainer();
    const deployed = { allowsDriver: (_kind: string, driver: string) => driver !== 'fake', config: { env: 'production' } } as unknown as App;
    container.instance(APP, deployed);
    const err = thrown(() => manager({ driver: 'fake' }, container).checkDrivers());
    expect(err).toMatchObject({ code: 'kernel.driver.local', context: { key: 'stats.driver' } });
    expect(err).toBeInstanceOf(LaunchwrightError);
  });
});
