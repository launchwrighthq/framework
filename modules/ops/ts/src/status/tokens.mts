import { token } from '@launchwrighthq/kernel';
import type { StatusApp } from './services/app.mts';
import type { StatusChatStore, StatusMuteStore } from './services/chats.mts';
import type { StatusEventSink } from './services/event.mts';
import type { StatusEventStore } from './services/events.mts';
import type { StatusStore } from './services/store.mts';

/** The status app: run() posts or edits the Telegram status message. */
export const OPS_STATUS_APP = token<StatusApp>('ops.status.app');
/** The store of the status app. A project can rebind it. */
export const OPS_STATUS_STORE = token<StatusStore>('ops.status.store');
/** The event router of the status app. Every source sends its events here. */
export const OPS_STATUS_ROUTER = token<StatusEventSink>('ops.status.router');
/** The chats of the status app: state, level, sources and quiet hours. */
export const OPS_STATUS_CHATS = token<StatusChatStore>('ops.status.chats');
/** The mutes of the status app. */
export const OPS_STATUS_MUTES = token<StatusMuteStore>('ops.status.mutes');
/** The event rows of the status app. */
export const OPS_STATUS_EVENTS = token<StatusEventStore>('ops.status.events');
