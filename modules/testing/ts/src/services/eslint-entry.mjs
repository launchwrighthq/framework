// The runtime entry of `@launchwrighthq/testing/eslint`. The types come from eslint/index.mts.
import { importTs } from './import-ts.mjs';

const mod = await importTs(new URL('../eslint/index.mts', import.meta.url).href);

export const { lwTestPlugin, lwPlugin } = mod;
export default mod.default;
