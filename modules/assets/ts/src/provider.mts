import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type AssetsConfig, assetsConfig } from './config.mts';
import { ASSETS_CONFIG } from './tokens.mts';

/** Binds the validated `assets` config section, so a boot checks it. Only `lw assets` moves data. */
export const assetsProvider = provider({
  name: 'assets',
  requires: ['kernel'],
  config: { section: 'assets', schema: assetsConfig },
  register(app) {
    app.singleton(ASSETS_CONFIG, (c) => c.get(CONFIG).section<AssetsConfig>('assets'));
  },
});
