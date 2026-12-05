import { token } from '@launchwrighthq/kernel';
import type { EnvRegistry } from './services/registry.mts';

/** The merged env registry of the project and its modules. */
export const ENV_REGISTRY = token<EnvRegistry>('env.registry');
