// The JobContext that a handler gets: lease and cancel state, ctx.effect and ctx.waitFor.
import { type Container, LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import type { ClaimedJob } from '../drivers/queue/contract.mts';
import { type EffectOptions, leaseLost } from './effects.mts';
import type { JobContext } from './job.mts';
import type { EffectLedger } from './ledger.mts';
import { WaitFor } from './wait.mts';

/** The state that the heartbeat of the worker changes during one run. */
export interface RunState {
  leaseLost: boolean;
  cancelRequested: boolean;
}

/** The error of `ctx.check()` after an operator asked to cancel the job. */
export function cancelled(id: string): LaunchwrightError {
  return new LaunchwrightError('queue.job.cancelled', `An operator asked to cancel job ${id}.`, { context: { id } });
}

function noLedger(kind: string): LaunchwrightError {
  return new LaunchwrightError('queue.effect.ledger', `Job "${kind}" calls ctx.effect, and the queue driver has no effect ledger.`, { context: { kind } });
}

export interface ContextInput {
  job: Pick<ClaimedJob, 'id' | 'kind' | 'attempts' | 'maxAttempts' | 'tenantId' | 'lastError'>;
  owner: string;
  signal: AbortSignal;
  container: Container;
  log: Logger;
  state: RunState;
  ledger?: EffectLedger | undefined;
}

/** The context of one run of a handler. */
export function jobContext(i: ContextInput): JobContext {
  const { job, state } = i;
  const check = (): void => {
    if (state.leaseLost) throw leaseLost(job.id);
    if (state.cancelRequested) throw cancelled(job.id);
  };
  return {
    id: job.id,
    kind: job.kind,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    tenantId: job.tenantId,
    lastError: job.lastError,
    signal: i.signal,
    container: i.container,
    log: i.log,
    get cancelRequested() {
      return state.cancelRequested;
    },
    check,
    async effect<T>(name: string, key: string, call: (key: string) => Promise<T>, options?: EffectOptions): Promise<T> {
      if (!i.ledger) throw noLedger(job.kind);
      check();
      return i.ledger.run(job.id, i.owner, name, key, call, options);
    },
    waitFor: (event, timeoutMs) => new WaitFor(event, timeoutMs === undefined ? {} : { afterMs: timeoutMs }),
  };
}

/**
 * A context for a handler that runs outside a worker, for example in a test or a QA command. It
 * has no effect ledger, so `ctx.effect` throws `queue.effect.ledger`.
 */
export function standaloneContext(base: Omit<ContextInput['job'], 'lastError'> & { lastError?: string | null; signal?: AbortSignal; container: Container; log: Logger }): JobContext {
  return jobContext({
    job: { ...base, lastError: base.lastError ?? null },
    owner: `standalone:${base.id}`,
    signal: base.signal ?? new AbortController().signal,
    container: base.container,
    log: base.log,
    state: { leaseLost: false, cancelRequested: false },
  });
}
