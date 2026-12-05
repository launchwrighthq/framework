import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type DevConfig, devConfig } from './config.mts';
import { DEV_CONFIG } from './tokens.mts';

/**
 * Checks config section `dev` at boot and binds it as DEV_CONFIG. `lw dev` reads the same section
 * from `launchwright.config.ts`, so a bad surface fails `app.boot()` too, not only a dev run.
 */
export const devProvider = provider({
  name: 'dev',
  requires: ['kernel'],
  config: { section: 'dev', schema: devConfig },
  register(app) {
    app.singleton(DEV_CONFIG, (c) => c.get(CONFIG).section<DevConfig>('dev'));
  },
  boot() {
    return undefined;
  },
});
