import { token } from '@launchwrighthq/kernel';
import type { AiMediaConfig } from './config.mts';

/** The validated `ai-media` config section, for TS code that queues work for a Python worker. */
export const AI_MEDIA_CONFIG = token<AiMediaConfig>('ai-media.config');
