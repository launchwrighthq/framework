// The runtime entry of `@launchwrighthq/testing/vitest`. The types come from vitest/index.mts.
import { importTs } from './import-ts.mjs';

export const { lwVitest, workspacePackages } = await importTs(new URL('../vitest/index.mts', import.meta.url).href);
