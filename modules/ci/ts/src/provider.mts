import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type CiConfig, ciConfig } from './config.mts';
import { RegistryManager } from './services/retention.mts';
import { CI_REGISTRIES } from './tokens.mts';

/**
 * Validates config section `ci` and binds the registry drivers of `lw ci prune`. Boot builds each
 * configured registry driver, so a missing token fails at boot. The test targets of
 * `lw verify --target` belong to the `testing` module; `lw verify` reads its section `testing`.
 */
export const ciProvider = provider({
  name: 'ci',
  requires: ['kernel'],
  config: { section: 'ci', schema: ciConfig },
  register(app) {
    app.singleton(CI_REGISTRIES, (c) => new RegistryManager(c.get(CONFIG).section<CiConfig>('ci').registry, c));
  },
  boot(app) {
    app.get(CI_REGISTRIES).checkDrivers();
  },
});
