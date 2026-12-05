import { token } from '@launchwrighthq/kernel';
import type { ReleaseConfig } from './config.mts';

/** The validated `release` config section. */
export const RELEASE_CONFIG = token<ReleaseConfig>('release.config');
