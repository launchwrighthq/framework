// The state of each step of a stepper. No DOM, no UI library.

export type StepState = 'done' | 'current' | 'running' | 'failed' | 'waiting';

export interface StepFacts {
  current: number;
  /** The indexes of the done steps. Absent: every step before the current one. */
  done?: readonly number[] | undefined;
  /** The current step is at work. */
  running?: boolean | undefined;
  /** The failed steps by index, each with its message. */
  failed?: Readonly<Record<number, unknown>> | undefined;
}

/** A failure wins over the current step, and the current step wins over done. */
export function stepState(index: number, { current, done, running, failed }: StepFacts): StepState {
  if (failed !== undefined && index in failed) return 'failed';
  if (index === current) return running ? 'running' : 'current';
  return (done === undefined ? index < current : done.includes(index)) ? 'done' : 'waiting';
}
