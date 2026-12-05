import { token } from '@launchwrighthq/kernel';
import type { TunnelManager } from './services/manager.mts';

/** The tunnel manager: `app.get(TUNNEL).driver().open(port)`. */
export const TUNNEL = token<TunnelManager>('tunnel');
