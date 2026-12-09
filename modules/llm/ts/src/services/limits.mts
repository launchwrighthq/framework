// The limits of a task (`limits` of contracts/llm-routing.schema.json): a timeout of each attempt,
// the retries of one link and a budget of the whole call.
import type { Clock } from '@launchwrighthq/kernel';
import { LlmError, type LlmErrorFacts } from './errors.mts';

/** The limits of one task. An absent field keeps the profile timeout, `retry.attempts` or no budget. */
export interface TaskLimits {
  /** The longest time of one attempt. The shorter of it and the profile timeout applies. */
  timeoutMs?: number | undefined;
  /** The retries after the first attempt on one link. It replaces `retry.attempts` for the task. */
  attempts?: number | undefined;
  /** The longest time of the whole call, across every link, retry and wait. */
  budgetMs?: number | undefined;
  /** `stop` (the default) ends the call at a 400 or 422; `next` tries the next link with no retry. */
  onInvalid?: 'stop' | 'next' | undefined;
  /** `fail` (the default) fails an answer that stopped at `max_tokens` with kind `truncated`; `accept` keeps it. */
  onTruncated?: 'fail' | 'accept' | undefined;
}

/** The problem of one call limit, or undefined for a good value. The same checks as the config. */
function limitProblem(key: keyof TaskLimits, value: unknown): string | undefined {
  if (key === 'onInvalid') return value === 'stop' || value === 'next' ? undefined : 'is not "stop" or "next"';
  if (key === 'onTruncated') return value === 'fail' || value === 'accept' ? undefined : 'is not "fail" or "accept"';
  if (key !== 'timeoutMs' && key !== 'attempts' && key !== 'budgetMs') return 'is not a limit';
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'is not an integer';
  return value < (key === 'attempts' ? 0 : 1) ? `is below ${key === 'attempts' ? 0 : 1}` : undefined;
}

/**
 * The limits of one call: each field that `call` sets replaces the field of the task. Throws
 * `llm.request.invalid` for a bad value, before any link runs.
 */
export function callLimits(task: TaskLimits, call: TaskLimits | undefined): TaskLimits {
  if (call === undefined) return task;
  const out: TaskLimits = { ...task };
  for (const [key, value] of Object.entries(call)) {
    if (value === undefined) continue;
    const problem = limitProblem(key as keyof TaskLimits, value);
    if (problem) throw new LlmError({ kind: 'invalid_request' }, `The call limit ${key} ${problem}: ${JSON.stringify(value)}.`);
    Object.assign(out, { [key]: value });
  }
  return out;
}

/** One failed link, for the message of a chain error. */
export interface LinkFailure {
  profile: string;
  model: string;
  err: LlmError;
}

/** The lines of a chain error: one per failed link. */
export function failureLines(failures: LinkFailure[]): string {
  return failures.map((f, i) => `${i}: ${f.profile}:${f.model} ${f.err.code} ${f.err.message}`).join('\n');
}

/** The budget of one call. It starts when the call starts. A call without `budgetMs` has no end. */
export class CallBudget {
  private readonly ends: number | undefined;

  constructor(
    readonly task: string,
    readonly budgetMs: number | undefined,
    private readonly now: () => number,
  ) {
    this.ends = budgetMs === undefined ? undefined : now() + budgetMs;
  }

  /** The milliseconds left, or undefined without a budget. */
  remainingMs(): number | undefined {
    return this.ends === undefined ? undefined : Math.max(0, this.ends - this.now());
  }

  /** True with less than 1 ms left: no attempt fits in it. */
  spent(): boolean {
    const left = this.remainingMs();
    return left !== undefined && left < 1;
  }

  /** True when a wait of `ms` reaches the end of the budget. */
  outlasts(ms: number): boolean {
    const left = this.remainingMs();
    return left !== undefined && ms >= left;
  }

  /** The timeout of the next attempt: the shorter of the task timeout and the budget left. */
  attemptMs(timeoutMs: number | undefined): number | undefined {
    const left = this.remainingMs();
    if (left === undefined) return timeoutMs;
    return timeoutMs === undefined ? left : Math.min(timeoutMs, left);
  }

  /** The error of a spent budget. It ends the chain: no other link runs. */
  error(failures: LinkFailure[]): LlmError {
    const last = failures.at(-1)?.err;
    const lines = failures.length > 0 ? `:\n${failureLines(failures)}` : '.';
    return new LlmError({ kind: 'timeout' }, `Task "${this.task}" spent its budget of ${this.budgetMs} ms${lines}`, {
      code: 'llm.budget.spent',
      ...(last ? { cause: last } : {}),
    });
  }
}

/**
 * The timeout of one attempt. `signal` aborts when the caller aborts or the timeout fires, so a
 * driver stops its request. `race` ends a wait at the timeout also for a driver that ignores the signal.
 */
export class AttemptTimer {
  readonly signal: AbortSignal | undefined;
  private readonly stop = new AbortController();
  private readonly expiry: Promise<never> | undefined;
  private timeout: LlmError | undefined;

  constructor(ms: number | undefined, clock: Clock, caller: AbortSignal | undefined, facts: Omit<LlmErrorFacts, 'kind'>) {
    if (ms === undefined) {
      this.signal = caller;
      return;
    }
    const attempt = new AbortController();
    this.signal = caller ? AbortSignal.any([caller, attempt.signal]) : attempt.signal;
    // `dispose` aborts the sleep after the attempt ends. That abort is the normal end of the timer.
    const fired = clock.sleep(ms, this.stop.signal).then(
      () => true,
      (err: unknown) => {
        if (this.stop.signal.aborted) return false;
        throw err;
      },
    );
    this.expiry = new Promise<never>((_, reject) => {
      fired.then((yes) => {
        if (!yes) return;
        this.timeout = new LlmError({ ...facts, kind: 'timeout' }, `The attempt did not end within ${ms} ms, the limit of the task.`);
        attempt.abort(this.timeout);
        reject(this.timeout);
      }, reject);
    });
  }

  /** Waits for `work`, or rejects with a `timeout` error when the timer fires first. */
  race<T>(work: Promise<T>): Promise<T> {
    return this.expiry ? Promise.race([work, this.expiry]) : work;
  }

  /** True after the timer fired. */
  get expired(): boolean {
    return this.timeout !== undefined;
  }

  /** The error of a failed attempt: the `timeout` error when the timer fired, else `err`. */
  errorOf(err: unknown): unknown {
    return this.timeout ?? err;
  }

  dispose(): void {
    this.stop.abort();
  }
}
