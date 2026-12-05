// The Playwright globalSetup of `lwPlaywright({ server })`. It starts one app server per
// worker before the run, gives the workers their base URLs through LW_E2E_BASE_URLS, and returns
// the teardown that stops the servers.
import type { FullConfig } from '@playwright/test';
import { checkoutOf } from '../../services/test-services.mts';
import { BASE_URLS, type E2eServer, startServers } from './servers.mts';

/** The metadata key under which `lwPlaywright` passes the server to this globalSetup. */
export const SERVER_KEY = 'lwE2eServer';

export default async function globalSetup(config: FullConfig): Promise<() => Promise<void>> {
  const server = config.metadata[SERVER_KEY] as E2eServer | undefined;
  if (server === undefined) return async () => undefined;
  const running = await startServers(server, { workers: config.workers, root: checkoutOf(config.rootDir) });
  process.env[BASE_URLS] = running.urls.join(',');
  return () => running.stop();
}
