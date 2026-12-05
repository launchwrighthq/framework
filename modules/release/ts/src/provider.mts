import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type ReleaseConfig, releaseConfig } from './config.mts';
import { RELEASE_CONFIG } from './tokens.mts';

/** Binds the validated `release` config section. The stamp is section `stamp` of the kernel. */
export const releaseProvider = provider({
  name: 'release',
  requires: ['kernel'],
  config: { section: 'release', schema: releaseConfig },
  register(app) {
    app.singleton(RELEASE_CONFIG, (c) => c.get(CONFIG).section<ReleaseConfig>('release'));
  },
});
