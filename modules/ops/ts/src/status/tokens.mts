import { token } from '@launchwrighthq/kernel';
import type { StatusApp } from './services/app.mts';
import type { StatusStore } from './services/store.mts';

/** The status app: run() posts or edits the Telegram status message. */
export const OPS_STATUS_APP = token<StatusApp>('ops.status.app');
/** The store of the status app. A project can rebind it. */
export const OPS_STATUS_STORE = token<StatusStore>('ops.status.store');
