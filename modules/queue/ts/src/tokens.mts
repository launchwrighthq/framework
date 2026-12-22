import { token } from '@launchwrighthq/kernel';
import type { IntervalRunner } from './services/interval.mts';
import type { QueueManager } from './services/manager.mts';
import type { Outbox } from './services/outbox.mts';
import type { ActiveTenants } from './services/tenants.mts';

/** The queue manager: drivers, `dispatch` and `worker`. */
export const QUEUE = token<QueueManager>('queue');

/** The event outbox of the project database. */
export const OUTBOX = token<Outbox>('queue.outbox');

/** The interval runner of the app. The queue provider starts it at boot and stops it at shutdown. */
export const INTERVALS = token<IntervalRunner>('queue.intervals');

/** The active tenants, for the schedules with `tenants: 'each'`. The `tenancy` provider binds it at boot. */
export const ACTIVE_TENANTS = token<ActiveTenants>('queue.activeTenants');
