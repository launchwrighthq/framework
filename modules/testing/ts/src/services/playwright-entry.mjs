// The runtime entry of `@launchwrighthq/testing/playwright`. The types come from playwright/index.mts.
import { importTs } from './import-ts.mjs';

export const { lwPlaywright, baseUrlFor, startServers } = await importTs(new URL('../playwright/index.mts', import.meta.url).href);
