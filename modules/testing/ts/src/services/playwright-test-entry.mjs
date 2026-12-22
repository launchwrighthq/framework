// The runtime entry of `@launchwrighthq/testing/playwright/test`. The types come from playwright/services/fixtures.mts.
import { importTs } from './import-ts.mjs';

export const { test, expect } = await importTs(new URL('../playwright/services/fixtures.mts', import.meta.url).href);
