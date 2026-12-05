import { token } from '@launchwrighthq/kernel';
import type { LoraCatalog } from './services/types.mts';

/** The LoRA catalog of the app. */
export const LORA = token<LoraCatalog>('lora');
