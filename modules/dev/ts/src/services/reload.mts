// The reload of a run: drain the workers, apply the migrations, restart the surfaces.
// Services, tunnels, ports and env slices stay.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { ProcessSpec, Supervisor } from './supervisor.mts';

export interface ReloadPlan {
  supervisor: Supervisor;
  /** The worker surfaces with their copies: they drain first. */
  workers: string[];
  /** The specs of every other surface of the run. */
  others: ProcessSpec[];
  /** Applies the pending migrations or runs the gate. Throws on a failure. */
  migrate: () => Promise<void>;
  timeoutMs: number;
  log: (line: string) => void;
}

function message(cause: unknown): string {
  if (cause instanceof LaunchwrightError) return `${cause.code}: ${cause.message}`;
  return messageOf(cause);
}

/**
 * Runs the steps of a reload and logs each one. Gives false when a step fails: a worker that does
 * not end within `timeoutMs`, a failed migration, or a surface that does not start again. After a
 * failed drain or migration, the drained workers start again on the code they find, and nothing
 * else changes.
 */
export async function reloadRun(r: ReloadPlan): Promise<boolean> {
  const seconds = Math.round(r.timeoutMs / 1000);
  r.log(r.workers.length > 0 ? `reload: draining ${r.workers.join(', ')}` : 'reload: no worker to drain');
  const late = await r.supervisor.hold(r.workers, r.timeoutMs);
  if (late.length > 0) {
    r.supervisor.release(r.workers);
    r.log(`reload: ${late.join(', ')} still runs ${seconds} s after SIGTERM; the drained workers start again, and the run keeps its surfaces`);
    return false;
  }
  r.log('reload: applying migrations');
  // A failed migration is the answer of this step: it goes to the log and the result, not up.
  const failure = await r.migrate().then(
    () => null,
    (cause: unknown) => ({ cause }),
  );
  if (failure !== null) {
    r.supervisor.release(r.workers);
    r.log(`reload: migration failed: ${message(failure.cause)}; the drained workers start again`);
    return false;
  }
  r.log(`reload: restarting ${[...r.workers, ...r.others.map((s) => s.name)].join(', ') || 'no surface'}`);
  r.supervisor.release(r.workers);
  const stuck = await r.supervisor.restartAndWait(r.others, r.timeoutMs);
  if (stuck.length > 0) {
    r.log(`reload: ${stuck.join(', ')} did not start again within ${seconds} s`);
    return false;
  }
  r.log('reload: the run serves again');
  return true;
}
