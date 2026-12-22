import { fileURLToPath } from 'node:url';
import type { PlaywrightTestConfig } from '@playwright/test';
import { TIMEOUTS } from '../services/timeouts.mts';
import { type WorkerInputs, workerCount } from '../services/workers.mts';
import { SERVER_KEY } from './services/global-setup.mts';
import type { E2eServer } from './services/servers.mts';

export { baseUrlFor, type E2eServer, type RunningServers, startServers } from './services/servers.mts';

/** Playwright runs at most this many workers: each one holds an app server and a database. */
const MAX_WORKERS = 4;

export interface LwPlaywrightOptions {
  /** Worker formula inputs. Each missing one comes from the host. */
  workers?: Partial<WorkerInputs>;
  /**
   * The app server of each worker. A globalSetup starts one per worker on a port from the dev port
   * registry, with its own database cloned from the template of `migrations`. A test reads its
   * server through the `baseURL` fixture of `test` from `@launchwrighthq/testing/playwright/test`.
   */
  server?: E2eServer;
}

/**
 * The Playwright config of the e2e tier: workers from the formula with a maximum
 * of 4, no retries, a trace on failure, 60 s per test and 10 s per expect.
 */
export function lwPlaywright(opts: LwPlaywrightOptions = {}): PlaywrightTestConfig {
  return {
    testDir: 'tests/e2e',
    testMatch: '**/*.e2e.mts',
    workers: Math.min(MAX_WORKERS, workerCount(opts.workers).workers),
    fullyParallel: true,
    forbidOnly: true,
    retries: 0,
    timeout: TIMEOUTS.playwright.test * 1000,
    expect: { timeout: TIMEOUTS.playwright.expect * 1000 },
    use: { trace: 'retain-on-failure' },
    ...(opts.server
      ? { globalSetup: fileURLToPath(new URL('../services/playwright-setup-entry.mjs', import.meta.url)), metadata: { [SERVER_KEY]: opts.server } }
      : {}),
  };
}
