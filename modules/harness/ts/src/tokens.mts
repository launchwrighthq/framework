import { token } from '@launchwrighthq/kernel';
import type { HarnessConfig } from './config.mts';

/** The validated `harness` config section. */
export const HARNESS_CONFIG = token<HarnessConfig>('harness.config');
