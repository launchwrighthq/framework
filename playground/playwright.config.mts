// The e2e tier of the playground (`tests/e2e/`). Each Playwright worker gets one app server: the
// playground API and the console app on one origin, from `tests/support/e2e-console-server.mts`.
import { lwPlaywright } from '@launchwrighthq/testing/playwright';
import { BROWSERS_PATH } from './tests/support/playground.mts';

// A runner can move HOME, so the browsers come from the cache of the account, as in the QA pass.
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= BROWSERS_PATH;

export default lwPlaywright({ server: { command: 'node --import tsx tests/support/e2e-console-server.mts', cwd: import.meta.dirname, readyPath: '/v1/console/me' } });
