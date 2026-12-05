import { token } from '@launchwrighthq/kernel';
import type { Flags } from './services/flags.mts';
import type { ConfigRegistry } from './services/registry.mts';
import type { ConfigService } from './services/service.mts';

/** The dynamic config service. The kernel's `CONFIG` is the static project config; this is not it. */
export const DYNAMIC_CONFIG = token<ConfigService>('config.dynamic');

/**
 * The registry of every dynamic key. The provider binds an empty one. A project binds its own:
 * `app.instance(CONFIG_REGISTRY, mergeConfigRegistries(authConfig, appConfig))`.
 */
export const CONFIG_REGISTRY = token<ConfigRegistry>('config.registry');

/** The feature flags of `DYNAMIC_CONFIG`: `app.get(FLAGS).enabled('feed.new_ranking', actor)`. */
export const FLAGS = token<Flags>('config.flags');
