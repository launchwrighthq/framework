import { provider } from '@launchwrighthq/kernel';
import { buildConfig } from './config.mts';

/**
 * Registers nothing. `build` runs at build time inside Vite and gives the app no service at run
 * time, so there is no token to bind and no driver to check. The provider exists so the module has
 * the same shape as every other module, and so `createApp` validates the `build` config section.
 */
export const buildProvider = provider({
  name: 'build',
  requires: ['kernel'],
  config: { section: 'build', schema: buildConfig },
  register() {
    return undefined;
  },
});
