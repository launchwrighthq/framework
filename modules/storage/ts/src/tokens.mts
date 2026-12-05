import { token } from '@launchwrighthq/kernel';
import type { StorageManager } from './services/manager.mts';

/** The storage manager: `app.get(STORAGE).driver()` gives the default driver. */
export const STORAGE = token<StorageManager>('storage');
