import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type HarnessConfig, harnessConfig } from './config.mts';
import { HARNESS_CONFIG } from './tokens.mts';

/**
 * Binds the validated `harness` config section. createApp checks the section, so a bad key
 * (an empty gate command, a store name with a space) fails with a BootError that names it.
 */
export const harnessProvider = provider({
  name: 'harness',
  requires: ['kernel'],
  config: { section: 'harness', schema: harnessConfig },
  register(app) {
    app.singleton(HARNESS_CONFIG, (c) => c.get(CONFIG).section<HarnessConfig>('harness'));
  },
});
