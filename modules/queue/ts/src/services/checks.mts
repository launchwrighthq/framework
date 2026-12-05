// Input checks that every queue driver runs before it enqueues.
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { checkEvent, type EnqueueInput, isJobKind, type QueueDriver } from '../drivers/queue/contract.mts';

function missing(driver: QueueDriver, capability: string, what: string): LaunchwrightError {
  return new LaunchwrightError('queue.capability', `Queue driver "${driver.name}" lacks the capability "${capability}", so it cannot take ${what}.`, {
    context: { driver: driver.name, capability },
  });
}

function invalid(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('queue.enqueue.invalid', message, { context });
}

/** Throws `queue.capability` when the driver lacks `notify`, and `queue.event.invalid` for a bad event name. */
function checkNotify(driver: QueueDriver, j: EnqueueInput): void {
  if (!driver.supports('notify')) throw missing(driver, 'notify', 'a notify event');
  try {
    checkEvent(j.notify ?? '');
  } catch (cause) {
    throw new LaunchwrightError('queue.event.invalid', `The notify event of job kind "${j.kind}" must be 1 to 200 characters.`, { cause, context: { kind: j.kind } });
  }
}

/**
 * Checks one enqueue against contracts/jobs/table.json and the capabilities of the driver.
 * Throws `queue.enqueue.invalid` for a bad value, `queue.capability` for a missing capability,
 * and `queue.delay.max` for a delay above the driver limit.
 */
export function checkEnqueue(driver: QueueDriver, j: EnqueueInput, now = (driver.clock ?? systemClock).now()): void {
  if (!isJobKind(j.kind)) {
    throw invalid(`Job kind "${j.kind}" is invalid. Use dotted snake case with at least two parts, for example mail.send.`, { kind: j.kind });
  }
  const priority = j.priority ?? 0;
  if (!Number.isInteger(priority) || priority < -32768 || priority > 32767) {
    throw invalid(`Priority ${priority} of job kind "${j.kind}" is not an integer from -32768 to 32767.`, { kind: j.kind, priority });
  }
  if (priority !== 0 && !driver.supports('priority')) throw missing(driver, 'priority', 'a priority');
  const maxAttempts = j.maxAttempts ?? 5;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw invalid(`maxAttempts ${maxAttempts} of job kind "${j.kind}" is not an integer of 1 or more.`, { kind: j.kind, maxAttempts });
  }
  if (j.payload !== undefined && (typeof j.payload !== 'object' || j.payload === null || Array.isArray(j.payload))) {
    throw invalid(`The payload of job kind "${j.kind}" must be a JSON object.`, { kind: j.kind });
  }
  if (j.dedupeKey !== undefined && !driver.supports('dedupe') && !driver.supports('exactlyOnceWindow')) {
    throw missing(driver, 'dedupe', 'a dedupe key');
  }
  if (j.tx !== undefined && !driver.supports('transactional')) throw missing(driver, 'transactional', 'a transaction');
  if (j.notify !== undefined) checkNotify(driver, j);
  if (j.runAt !== undefined) {
    if (Number.isNaN(j.runAt.getTime())) throw invalid(`runAt of job kind "${j.kind}" is an invalid date.`, { kind: j.kind });
    const delay = j.runAt.getTime() - now;
    if (delay > 0 && !driver.supports('delay')) throw missing(driver, 'delay', 'a runAt in the future');
    if (driver.maxDelayMs !== undefined && delay > driver.maxDelayMs) {
      throw new LaunchwrightError('queue.delay.max', `Queue driver "${driver.name}" delays a job by at most ${driver.maxDelayMs} ms; runAt is ${delay} ms away.`, {
        context: { driver: driver.name, maxDelayMs: driver.maxDelayMs, delayMs: delay },
      });
    }
  }
}
