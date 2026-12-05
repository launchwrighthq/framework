import { token } from '@launchwrighthq/kernel';
import type { Approvals } from './services/types.mts';

/**
 * The approval queue and its kind registry. A module adds its kinds in its own `register()`:
 * `app.get(APPROVALS).register(kind)`.
 */
export const APPROVALS = token<Approvals>('approvals');
