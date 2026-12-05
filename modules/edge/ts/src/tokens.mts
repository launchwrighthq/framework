import { token } from '@launchwrighthq/kernel';
import type { EdgeManager } from './services/manager.mts';

/** The edge manager: `app.get(EDGE).capability('purge')` gives the purge driver of the configured provider. */
export const EDGE = token<EdgeManager>('edge');

/** The fetch of every provider call. Unbound, the drivers use the global fetch. Tests bind a replay. */
export const EDGE_FETCH = token<typeof fetch>('edge.fetch');
