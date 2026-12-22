// The interval runner: short periodic work that runs on one process, never twice at once, after the app is ready.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Lifecycle, type Logger, systemClock } from '@launchwrighthq/kernel';
import { errorText } from '../drivers/queue/contract.mts';
import { leader } from './leader.mts';

export interface IntervalOptions {
  /** Each run holds leader lock `<name>`, so one process runs it. Default true. Needs a database. */
  leader?: boolean;
  /** The leader lock of the runs, when it is not the task name. A function is read at each run. */
  lock?: string | (() => string);
  /** Runs once as soon as the app is ready, then every `everyMs`. Default false. */
  atStart?: boolean;
}

function isInterval(ms: number): boolean {
  return Number.isInteger(ms) && ms >= 1;
}

/** What one tick did. */
export type IntervalOutcome = 'ran' | 'failed' | 'busy' | 'not_leader' | 'not_ready';

/** The work of one tick. `signal` aborts when the runner stops. */
export type IntervalWork = (ctx: { signal: AbortSignal }) => Promise<void>;

export interface IntervalRunnerDeps {
  /** The database of the leader locks. Without it, every task runs as if it led. */
  db?: Db | undefined;
  clock?: Clock | undefined;
  log?: Logger | undefined;
  /** The readiness gate: the runner waits for `whenReady()` and skips a tick while not `ready`. */
  lifecycle?: Pick<Lifecycle, 'ready' | 'whenReady'> | undefined;
  /** False on a process that runs no scheduled job (`app.runs('jobs')`): `every()` adds nothing. Default true. */
  enabled?: boolean | undefined;
}

interface Task {
  name: string;
  every: () => number;
  /** The last good value of `every`: the wait when a read fails. */
  everyMs: number;
  work: IntervalWork;
  leader: boolean;
  lock: () => string;
  atStart: boolean;
}

/**
 * Runs named tasks every `everyMs`. A tick of a task whose previous run is
 * still open is skipped (`busy`), so a slow run never overlaps itself. With a database, each run
 * takes leader lock `<name>` and gives it back after the run, so one process runs it. Nothing runs
 * before the app is ready, and a process with `enabled` false registers nothing. A failed run logs
 * `queue.interval.failed`; the next tick runs as usual.
 */
export class IntervalRunner {
  private readonly tasks = new Map<string, Task>();
  private readonly running = new Map<string, Promise<IntervalOutcome>>();
  private readonly loops = new Set<Promise<void>>();
  private readonly stopping = new AbortController();
  private started = false;
  private readonly clock: Clock;

  constructor(private readonly deps: IntervalRunnerDeps = {}) {
    this.clock = deps.clock ?? systemClock;
  }

  /** The names of the registered tasks. */
  get names(): string[] {
    return [...this.tasks.keys()];
  }

  /**
   * Adds a task. `every` is a number of milliseconds, or a function that the runner reads before
   * each wait, so a config change takes effect at the next run. Throws `queue.interval.duplicate`
   * for a second task of one name and `queue.interval.every` for a first interval that is not a
   * positive integer. After `start()`, the task starts at once.
   */
  every(name: string, every: number | (() => number), work: IntervalWork, opts: IntervalOptions = {}): void {
    if (this.tasks.has(name)) throw new LaunchwrightError('queue.interval.duplicate', `An interval task named "${name}" exists.`, { context: { name } });
    const read = typeof every === 'function' ? every : () => every;
    const everyMs = read();
    if (!isInterval(everyMs)) {
      throw new LaunchwrightError('queue.interval.every', `Interval task "${name}": ${everyMs} ms is not a positive integer.`, { context: { name, everyMs } });
    }
    if (this.deps.enabled === false) {
      this.deps.log?.debug('queue.interval.off_role', { name });
      return;
    }
    const task: Task = { name, every: read, everyMs, work, leader: opts.leader ?? true, lock: typeof opts.lock === 'function' ? opts.lock : () => (opts.lock as string | undefined) ?? name, atStart: opts.atStart ?? false };
    this.tasks.set(name, task);
    if (this.started) this.loop(task);
  }

  /** Starts the timer of each task. A second call does nothing. */
  start(): void {
    if (this.started) return;
    this.started = true;
    for (const task of this.tasks.values()) this.loop(task);
  }

  /** Stops the timers, aborts the open runs and waits for them. */
  async stop(): Promise<void> {
    this.stopping.abort();
    await Promise.all([...this.loops]);
    await Promise.all([...this.running.values()]);
  }

  /** Runs one tick of task `name` now. Throws `queue.interval.unknown` for a name without a task. */
  run(name: string): Promise<IntervalOutcome> {
    const task = this.tasks.get(name);
    if (!task) throw new LaunchwrightError('queue.interval.unknown', `No interval task named "${name}".`, { context: { name } });
    return this.tick(task);
  }

  private loop(task: Task): void {
    const signal = this.stopping.signal;
    const run = (async () => {
      if (this.deps.lifecycle && !(await this.deps.lifecycle.whenReady())) return;
      if (task.atStart && !signal.aborted) void this.tick(task);
      while (!signal.aborted) {
        try {
          await this.clock.sleep(this.nextWait(task), signal);
        } catch (err) {
          if (!signal.aborted) this.deps.log?.error('queue.interval.timer_failed', { name: task.name, error: errorText(err) });
          return;
        }
        void this.tick(task);
      }
    })();
    this.loops.add(run);
    void run.finally(() => this.loops.delete(run));
  }

  /** The wait before the next tick. A value that is not a positive integer, or a read that throws, logs `queue.interval.every`, and the last good value stays. */
  private nextWait(task: Task): number {
    try {
      const everyMs = task.every();
      if (isInterval(everyMs)) task.everyMs = everyMs;
      else this.deps.log?.error('queue.interval.every', { name: task.name, everyMs, kept: task.everyMs });
    } catch (err) {
      this.deps.log?.error('queue.interval.every', { name: task.name, error: errorText(err), kept: task.everyMs });
    }
    return task.everyMs;
  }

  private tick(task: Task): Promise<IntervalOutcome> {
    if (this.deps.lifecycle && !this.deps.lifecycle.ready) return Promise.resolve('not_ready');
    if (this.running.has(task.name)) {
      this.deps.log?.debug('queue.interval.busy', { name: task.name });
      return Promise.resolve('busy');
    }
    const run = this.execute(task).finally(() => this.running.delete(task.name));
    this.running.set(task.name, run);
    return run;
  }

  private async execute(task: Task): Promise<IntervalOutcome> {
    const lock = task.leader && this.deps.db ? leader(task.lock(), this.deps.db) : undefined;
    let failure: unknown;
    try {
      // The runner can stop while the run waits for the lock. The work must not start then.
      if (lock && (!(await lock.acquire()) || this.stopping.signal.aborted)) return 'not_leader';
      await task.work({ signal: this.stopping.signal });
    } catch (err) {
      failure = err;
    } finally {
      if (lock) {
        await lock.release().catch((err: unknown) => this.deps.log?.warn('queue.interval.release_failed', { name: task.name, error: errorText(err) }));
      }
    }
    if (failure === undefined) return 'ran';
    // The run belongs to the timer, so its error goes to the log, and the next tick runs as usual.
    this.deps.log?.error('queue.interval.failed', { name: task.name, error: errorText(failure) });
    return 'failed';
  }
}
