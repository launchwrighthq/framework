import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { testingProvider } from '@launchwrighthq/testing';
import { ciConfig, ciProvider } from '../../src/index.mts';

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const err = await Promise.resolve()
    .then(() => createApp({ providers: [testingProvider, ciProvider], config: { ci: config }, env: 'production' }).boot())
    .then(
      () => undefined,
      (e: unknown) => e,
    );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('ciProvider', () => {
  it('boots with the defaults: runner github and an empty gate', async () => {
    const app = createApp({ providers: [testingProvider, ciProvider], config: {} });
    await app.boot();
    expect(ciConfig.parse({})).toMatchObject({ runner: 'github', gate: [] });
    await app.shutdown();
  });

  it('refuses the removed remote key: test targets replace ci.remote', () => {
    const issues = ciConfig.safeParse({ remote: { default: 'devbox' } }).error?.issues ?? [];
    expect(issues).toMatchObject([{ code: 'unrecognized_keys', keys: ['remote'] }]);
  });

  it('runs one gate step at a time by default', () => {
    expect(ciConfig.parse({}).parallel).toBe(1);
  });

  it('gives a gate step a budget of 30 minutes by default', () => {
    expect(ciConfig.parse({}).budgetMs).toBe(1_800_000);
  });

  it('matches the release id and no moving tag with the default build tag', () => {
    const buildTag = new RegExp(ciConfig.parse({}).registry.buildTag);
    expect(['1842-a1b2c3d', 'latest', 'main', 'a1b2c3d'].map((tag) => buildTag.test(tag))).toEqual([true, false, false, false]);
  });

  it.each([
    [{ runner: 'self-hosted' }, 'ci.labels'],
    [{ runner: 'gitlab' }, 'ci.runner'],
    [{ labels: ['bad label'] }, 'ci.labels.0'],
    [{ gate: [{ name: 'lint' }] }, 'ci.gate.0.cmd'],
    [{ gate: [{ name: 'a', cmd: 'x' }, { name: 'a', cmd: 'y' }] }, 'ci.gate.1.name'],
    [{ gate: [{ name: 'test', cmd: 'x', after: ['build'] }, { name: 'build', cmd: 'y' }] }, 'ci.gate.0.after.0'],
    [{ parallel: 0 }, 'ci.parallel'],
    [{ registry: { default: 'ghcr', drivers: { ghcr: { owner: 'acme' } } } }, 'ci.registry.drivers.ghcr.token'],
  ])('a missing or bad key fails boot with BootError that names the key (%#)', async (config, key) => {
    const err = await bootError(config);
    expect(err.context.key).toBe(key);
    expect(err.message).toContain(key);
  });
});
