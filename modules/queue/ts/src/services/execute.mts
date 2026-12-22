// One run of a claimed job: heartbeat, handler, and the record of its outcome.
import { TENANT_SCOPE, tenantScope } from '@launchwrighthq/db';
import { type Clock, type Container, LaunchwrightError, type Logger, runWithTrace, traceFromCarrier } from '@launchwrighthq/kernel';
import { type ClaimedJob, errorText, type QueueDriver, resultJson } from '../drivers/queue/contract.mts';
import { cancelled, jobContext, type RunState } from './context.mts';
import { type AnyJobDef, backoffMs, DEFAULT_BACKOFF, isPermanent, parsePayload, PermanentJobError } from './job.mts';
import type { EffectLedger } from './ledger.mts';
import { inTenantOf } from './tenants.mts';
import { WaitFor } from './wait.mts';

export interface ExecuteDeps {
  driver: QueueDriver;
  owner: string;
  leaseMs: number;
  heartbeatMs: number;
  clock: Clock;
  def: AnyJobDef | undefined;
  container: Container;
  log: Logger;
  backoff?: { baseMs: number; maxMs: number } | undefined;
  ledger?: EffectLedger | undefined;
  /** The largest job result in bytes of JSON (config `queue.resultMaxBytes`). */
  resultMaxBytes?: number | undefined;
}

type Outcome = { ok: true; result: string | null } | { ok: false; error: unknown };

function isStateError(err: unknown): boolean {
  return err instanceof LaunchwrightError && err.code === 'queue.job.state';
}

/** Renews the lease every `heartbeatMs`. A lost lease or a cancel request aborts `lease`. */
function startHeartbeat(j: ClaimedJob, d: ExecuteDeps, state: RunState, lease: AbortController): NodeJS.Timeout {
  return setInterval(() => {
    d.driver.heartbeat(j.id, d.leaseMs, d.owner).then(
      (cancel) => {
        if (cancel !== true || state.cancelRequested) return;
        state.cancelRequested = true;
        d.log.info('queue.job.cancel_seen', { id: j.id, kind: j.kind });
        lease.abort(cancelled(j.id));
      },
      (err: unknown) => {
        if (isStateError(err)) {
          state.leaseLost = true;
          d.log.warn('queue.job.lease_lost', { id: j.id, kind: j.kind });
          lease.abort(err);
          return;
        }
        d.log.warn('queue.job.heartbeat_failed', { id: j.id, kind: j.kind, error: errorText(err) });
      },
    );
  }, d.heartbeatMs);
}

async function runHandler(j: ClaimedJob, d: ExecuteDeps, scope: Container, state: RunState, signal: AbortSignal): Promise<Outcome> {
  try {
    const def = d.def;
    if (!def) throw new LaunchwrightError('queue.job.unknown', `No handler for job kind "${j.kind}" in this worker.`, { context: { kind: j.kind } });
    if (j.tenantId !== null) scope.instance(TENANT_SCOPE, tenantScope(j.tenantId));
    const ctx = jobContext({ job: j, owner: d.owner, signal, container: scope, log: d.log.child({ job: j.id, kind: j.kind }), state, ledger: d.ledger });
    const value = await inTenantOf(scope, j.tenantId, () => def.handle(parsePayload(def, j.payload), ctx));
    try {
      return { ok: true, result: resultJson(j.id, value, d.resultMaxBytes) };
    } catch (err) {
      return { ok: false, error: new PermanentJobError((err as LaunchwrightError).message, { cause: err, context: { id: j.id } }) };
    }
  } catch (err) {
    return { ok: false, error: err };
  }
}

/** Writes the outcome: cancelled, waiting, succeeded with its result, or failed with a retry time. */
async function record(j: ClaimedJob, d: ExecuteDeps, state: RunState, out: Outcome): Promise<void> {
  const { driver, log } = d;
  if (state.cancelRequested && driver.stopCancelled) return driver.stopCancelled(j.id, d.owner);
  if (out.ok) return driver.complete(j.id, d.owner, out.result);
  if (out.error instanceof WaitFor && driver.suspend) {
    log.info('queue.job.waiting', { id: j.id, kind: j.kind, event: out.error.event });
    return driver.suspend(j.id, out.error.event, out.error.end(d.clock.now()), d.owner);
  }
  const permanent = d.def === undefined || isPermanent(out.error);
  const retryAt = permanent ? undefined : new Date(d.clock.now() + backoffMs(j.attempts, d.def?.backoff ?? d.backoff ?? DEFAULT_BACKOFF));
  log.warn('queue.job.failed', { id: j.id, kind: j.kind, attempts: j.attempts, maxAttempts: j.maxAttempts, permanent, error: errorText(out.error) });
  return driver.fail(j.id, errorText(out.error), retryAt, d.owner);
}

/**
 * Runs one claimed job and records the outcome through the driver. A lost lease is logged, never
 * thrown. The run continues the trace of the producer (`j.trace`), else it starts a new trace.
 */
export function executeJob(j: ClaimedJob, d: ExecuteDeps): Promise<void> {
  return runWithTrace(traceFromCarrier(j.trace), () => executeIn(j, d));
}

async function executeIn(j: ClaimedJob, d: ExecuteDeps): Promise<void> {
  const state: RunState = { leaseLost: false, cancelRequested: false };
  const lease = new AbortController();
  const heartbeat = startHeartbeat(j, d, state, lease);
  const scope = d.container.createScope();
  let out: Outcome;
  try {
    out = await runHandler(j, d, scope, state, lease.signal);
  } finally {
    clearInterval(heartbeat);
  }
  try {
    await scope.dispose();
  } catch (err) {
    d.log.warn('queue.job.scope_dispose_failed', { id: j.id, kind: j.kind, error: errorText(err) });
  }
  try {
    await record(j, d, state, out);
  } catch (err) {
    if (isStateError(err)) {
      d.log.warn('queue.job.lease_lost', { id: j.id, kind: j.kind });
      return;
    }
    d.log.error('queue.job.record_failed', { id: j.id, kind: j.kind, error: errorText(err) });
  }
}
