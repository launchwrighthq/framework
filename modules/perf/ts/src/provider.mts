import { provider } from '@launchwrighthq/kernel';
import { perfConfig } from './config.mts';

/**
 * Registers nothing. `perf` measures a production build from the command line and gives the app
 * no service at run time. The provider exists so that `createApp` validates the `perf` section,
 * and a typo in it fails boot.
 */
export const perfProvider = provider({
  name: 'perf',
  requires: ['kernel'],
  config: { section: 'perf', schema: perfConfig },
  register() {
    return undefined;
  },
});
