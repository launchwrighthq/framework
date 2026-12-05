import { token } from '@launchwrighthq/kernel';
import type { PreferenceService } from './services/preferences.mts';
import type { QueueWake } from './services/queue-actions.mts';

/** The saved console preferences per tenant and user. */
export const CONSOLE_PREFERENCES = token<PreferenceService>('console.preferences');

/**
 * The wake of the queue transport for the jobs that a console action made claimable. The project
 * binds it when its queue driver sends wake messages. Without it, the claim poll finds the jobs.
 */
export const CONSOLE_QUEUE_WAKE = token<QueueWake>('console.queue.wake');
