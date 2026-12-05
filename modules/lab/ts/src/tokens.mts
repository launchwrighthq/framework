import { token } from '@launchwrighthq/kernel';
import type { LabConfig } from './config.mts';

/** The parsed config section `lab`. */
export const LAB_CONFIG = token<LabConfig>('lab.config');
