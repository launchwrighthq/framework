import { token } from '@launchwrighthq/kernel';
import type { RegistryManager } from './services/retention.mts';

/** The registry drivers of `lw ci prune`. */
export const CI_REGISTRIES = token<RegistryManager>('ci.registry');
