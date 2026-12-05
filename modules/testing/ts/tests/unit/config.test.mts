import { describe, expect, it } from 'vitest';
import { testingConfig } from '../../src/config.mts';
import { TIMEOUTS } from '../../src/services/timeouts.mts';

describe('testingConfig', () => {
  it('holds the preset values that the rule file shows', () => {
    const cfg = testingConfig.parse({});
    expect(cfg.timeouts).toEqual(TIMEOUTS);
    expect(cfg.workerFormula).toBe('max(1, min(cpus - 1, floor((min(MemAvailable, cgroup headroom) - 4 GiB) / 1.5 GiB), 16, LW_TEST_WORKERS, DEVBOX_TOKENS))');
    for (const key of ['tiers', 'names', 'rules', 'placement', 'skeletons'] as const) expect(cfg[key]).toMatch(/^\S/);
  });

  it('refuses a project timeout, because no project sets one', () => {
    const result = testingConfig.safeParse({ timeouts: { vitest: { test: 5, hook: 5 } } });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['timeouts'], message: 'is a fixed value of the testing preset (spec 2.8.3, 2.15); remove the key' }),
    ]);
  });

  it('keeps a testing.passEnv name and refuses a credential-shaped one', () => {
    expect(testingConfig.parse({ passEnv: ['JAVA_HOME', 'KEYCLOAK_URL'] }).passEnv).toEqual(['JAVA_HOME', 'KEYCLOAK_URL']);
    for (const name of ['API_KEY', 'GITHUB_TOKEN', 'DB_PASSWORD', 'secret_value']) {
      const result = testingConfig.safeParse({ passEnv: [name] });
      expect(result.error?.issues).toEqual([expect.objectContaining({ path: ['passEnv', 0], message: expect.stringContaining('looks like a credential') })]);
    }
  });

  it('takes a known service kind by name and a service of any image', () => {
    const services = testingConfig.parse({ services: ['redis', { name: 'mailpit', image: 'axllent/mailpit:v1.21', ports: { smtp: 1025 } }] }).services;
    expect(services).toEqual(['redis', { name: 'mailpit', image: 'axllent/mailpit:v1.21', ports: { smtp: 1025 }, env: {}, containerEnv: {} }]);
  });

  it('refuses an image service with the name of a known kind or a twice-used name', () => {
    expect(testingConfig.safeParse({ services: [{ name: 'redis', image: 'redis:8' }] }).error?.issues).toEqual([
      expect.objectContaining({ path: ['services', 0, 'name'], message: expect.stringContaining('known kind') }),
    ]);
    expect(testingConfig.safeParse({ services: ['redis', 'redis'] }).error?.issues).toEqual([expect.objectContaining({ message: 'names a service twice' })]);
  });

  it('reads the two waits of the test services from the section', () => {
    const cfg = testingConfig.parse({ servicesWaitSeconds: 90, servicesLockWaitMs: 300_000 });
    expect([cfg.servicesWaitSeconds, cfg.servicesLockWaitMs]).toEqual([90, 300_000]);
  });

  it('refuses a worker cap that is no positive whole number', () => {
    expect(testingConfig.parse({ workerCaps: { jvm: 2 } }).workerCaps).toEqual({ jvm: 2 });
    expect(testingConfig.safeParse({ workerCaps: { jvm: 0 } }).success).toBe(false);
    expect(testingConfig.safeParse({ workerCaps: { 'not jvm': 2 } }).success).toBe(false);
  });

  it('parses a config that it parsed before to the same value', () => {
    const once = testingConfig.parse({ workers: 3 });
    expect(testingConfig.parse(once)).toEqual(once);
  });
});
