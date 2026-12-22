// The `globalSetup` file of `lwPlaywright({ server })`. Playwright loads it by path from node_modules.
import { importTs } from './import-ts.mjs';

export default (await importTs(new URL('../playwright/services/global-setup.mts', import.meta.url).href)).default;
