// The events of `proxy`. `ProxyPool` emits each one through the kernel event bus after the change
// commits. The Python pool emits the same names with the same payload keys.
// contracts/events/proxy.json lists them.
import { defineEvent } from '@launchwrighthq/kernel';
import type { FaultScope } from './drivers/proxy/contract.mts';

export interface AssignmentChangedPayload {
  assignmentId: number;
  holder: string;
  task: string;
  /** The `proxy.exits` row id: `<profile>:<external_id>`. */
  exitId: string;
  /** Why the assignment ended: a release reason of `proxy.assignments`. Null for a new assignment. */
  reason: string | null;
}

export interface ExitBannedPayload {
  exitId: string;
  task: string;
  /** The subject of the ban. Null for a ban of the whole task. */
  subject: string | null;
  /** The live assignments of the task on the exit that the ban released. */
  released: number;
}

export interface FaultReportedPayload {
  assignmentId: number;
  task: string;
  profile: string;
  exitId: string;
  scope: Exclude<FaultScope, 'TRANSIENT'>;
}

export const assignmentCreated = defineEvent<AssignmentChangedPayload>('proxy.assignment_created');
export const assignmentReleased = defineEvent<AssignmentChangedPayload>('proxy.assignment_released');
export const exitBanned = defineEvent<ExitBannedPayload>('proxy.exit_banned');
/** A `SESSION` report (the ban and the release follow as their own events) or a `PROVIDER` report that opens the breaker. */
export const faultReported = defineEvent<FaultReportedPayload>('proxy.fault_reported');
