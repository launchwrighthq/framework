// The job states and the operator actions of the queue page. No imports, so the page
// bundle and the server read one table.

export const JOB_STATES = ['queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled', 'waiting', 'paused'] as const;
export type QueueJobState = (typeof JOB_STATES)[number];

export const EFFECT_STATES = ['reserved', 'submitted', 'confirmed', 'failed', 'uncertain'] as const;
export type QueueEffectState = (typeof EFFECT_STATES)[number];

export type JobAction = 'cancel' | 'pause' | 'resume' | 'replay' | 'release';

/**
 * The states each action takes. A running job takes `cancel` as a request that its worker reads at
 * the next heartbeat. `release` takes only a waiting job that a lease loss held (`heldEvent`).
 */
export const ACTION_FROM: Readonly<Record<JobAction, readonly QueueJobState[]>> = {
  pause: ['queued', 'failed', 'waiting'],
  resume: ['paused'],
  replay: ['dead'],
  release: ['waiting'],
  cancel: ['queued', 'failed', 'waiting', 'paused', 'running'],
};

/** The event of a job that `onLeaseLoss: 'hold'` holds for an operator (contracts/jobs/states.json). */
export const heldEvent = (jobId: string): string => `job.held:${jobId}`;

/** The event of the jobs that wait for an effect to settle. */
export const settledEvent = (effectId: string): string => `effect.settled:${effectId}`;

/** True when `action` applies to a job in `state` whose lease owner (the wait event) is `leaseOwner`. */
export function actionApplies(action: JobAction, job: { id: string; state: QueueJobState; leaseOwner: string | null }): boolean {
  if (!ACTION_FROM[action].includes(job.state)) return false;
  return action !== 'release' || job.leaseOwner === heldEvent(job.id);
}

/** The largest saved result of an effect, in bytes of JSON. */
export const RESULT_MAX_BYTES = 64 * 1024;
