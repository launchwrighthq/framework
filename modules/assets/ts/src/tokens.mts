import { token } from '@launchwrighthq/kernel';
import type { AssetsConfig } from './config.mts';

/** The validated `assets` config section. */
export const ASSETS_CONFIG = token<AssetsConfig>('assets.config');
