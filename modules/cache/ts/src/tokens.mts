import { token } from '@launchwrighthq/kernel';
import type { CacheManager } from './services/manager.mts';

/** The cache manager. */
export const CACHE = token<CacheManager>('cache');
