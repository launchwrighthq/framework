// The playground runs its tests on the testing preset, like every project of `lw new`.
// The root is this folder: the playground sits inside the framework workspace, and the config
// paths of `launchwright.config.ts` are relative to it. Each tests/ folder holds a
// vitest.plugins.mts with the Solid and React plugins of tests/support/vite-plugins.mts.
import { lwVitest } from '@launchwrighthq/testing/vitest';

export default lwVitest({ root: import.meta.dirname });
