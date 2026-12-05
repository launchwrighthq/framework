import { token } from '@launchwrighthq/kernel';
import type { DevConfig } from './config.mts';

/** The parsed config section `dev`: surfaces, services and env files. */
export const DEV_CONFIG = token<DevConfig>('dev.config');
