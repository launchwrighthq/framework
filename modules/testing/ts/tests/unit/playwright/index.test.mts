import { describe, expect, it } from 'vitest';
import { withEnv } from '../../../src/services/with-env.mts';
import { lwPlaywright } from '../../../src/playwright/index.mts';
import { SERVER_KEY } from '../../../src/playwright/services/global-setup.mts';

const HOST = { cpus: 32, memAvailable: 64 * 1024 ** 3, cpuMax: null, cgroupMemory: null };

describe('lwPlaywright', () => {
  it('sets the e2e run settings of spec 2.8.5', async () => {
    const config = await withEnv({ LW_TEST_WORKERS: undefined, DEVBOX_TOKENS: undefined }, () => lwPlaywright({ workers: HOST }));
    expect(config).toMatchObject({
      testDir: 'tests/e2e',
      testMatch: '**/*.e2e.mts',
      retries: 0,
      timeout: 60000,
      expect: { timeout: 10000 },
      forbidOnly: true,
      workers: 4,
      use: { trace: 'retain-on-failure' },
    });
  });

  it('takes fewer workers when the formula gives fewer', async () => {
    const config = await withEnv({ LW_TEST_WORKERS: '2' }, () => lwPlaywright({ workers: HOST }));
    expect(config.workers).toBe(2);
  });

  it('starts the app servers in a globalSetup when a server is given', async () => {
    const server = { command: 'pnpm --dir apps/api start --port {port}', migrations: 'packages/db/migrations' };
    const config = await withEnv({ LW_TEST_WORKERS: '2' }, () => lwPlaywright({ workers: HOST, server }));
    expect(String(config.globalSetup)).toMatch(/playwright[\\/]services[\\/]global-setup\.mts$/);
    expect(config.metadata).toEqual({ [SERVER_KEY]: server });
  });

  it('has no globalSetup without a server', async () => {
    const config = await withEnv({ LW_TEST_WORKERS: '2' }, () => lwPlaywright({ workers: HOST }));
    expect(config.globalSetup).toBeUndefined();
  });
});
