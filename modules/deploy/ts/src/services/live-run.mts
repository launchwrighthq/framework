// The live record and the step logs of one apply run, written to the run store while the run goes on.
import type { Clock } from '@launchwrighthq/kernel';
import { RUN_FLUSH_MS, RUN_HEARTBEAT_MS, RUN_PROGRESS_MS } from '../drivers/run-store/contract.mts';
import { LiveWriteQueue } from './live-queue.mts';
import { type Masker, maskDeep } from './mask.mts';
import type { RunRecord, RunStore, StepProgress } from './run-record.mts';
import { StepLogBuffer } from './step-log.mts';

/** The intervals of the live writes and the runs that a store keeps (config `deploy.runStore`). */
export interface LiveSettings {
  heartbeatMs: number;
  flushMs: number;
  progressMs: number;
  keepRuns: number;
}

export interface LiveRunOptions {
  store: RunStore;
  /** The record of the engine. The engine changes it, and each write stores a masked copy. */
  record: RunRecord;
  mask: Masker;
  clock: Clock;
  heartbeatMs?: number;
  flushMs?: number;
  progressMs?: number;
  err(line: string): void;
}

interface RunningStep {
  name: string;
  log: StepLogBuffer;
  flush: AbortController;
  /** The latest milestone that the record does not hold yet. */
  progress?: StepProgress;
  /** True while a record write for a milestone waits. */
  progressDue?: boolean;
}

/** Calls `tick` once after `ms`, unless `signal` aborts first. */
async function after(clock: Clock, ms: number, signal: AbortSignal, tick: () => void): Promise<void> {
  try {
    await clock.sleep(ms, signal);
  } catch (e) {
    if (signal.aborted) return;
    throw e;
  }
  tick();
}

/** Calls `tick` every `ms` until `signal` aborts. */
async function every(clock: Clock, ms: number, signal: AbortSignal, tick: () => void): Promise<void> {
  while (!signal.aborted) {
    try {
      await clock.sleep(ms, signal);
    } catch (e) {
      if (signal.aborted) return;
      throw e;
    }
    tick();
  }
}

/**
 * Writes the record of a run at its start, at each step event, on each heartbeat and at its end,
 * and the log of each step on each flush and at the step end. A milestone reaches the record at
 * once when no record write ran in the last `progressMs`, else `progressMs` after the last one, so
 * a burst of milestones makes one write. No call waits for the store.
 */
export class LiveRun {
  private readonly queue: LiveWriteQueue;
  private readonly stop = new AbortController();
  private readonly loops: Array<Promise<void>> = [];
  private step: RunningStep | undefined;
  /** The clock time of the last record write. */
  private wroteAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly o: LiveRunOptions) {
    this.queue = new LiveWriteQueue(o.mask, o.err);
  }

  /** Writes the record as it is and starts the heartbeat. */
  start(): void {
    this.write();
    this.loops.push(every(this.o.clock, this.o.heartbeatMs ?? RUN_HEARTBEAT_MS, this.stop.signal, () => this.write()));
  }

  /** Writes the record with the step running, and starts the log flush of the step. */
  stepStarted(name: string): void {
    this.closeStep();
    const step: RunningStep = { name, log: new StepLogBuffer(), flush: new AbortController() };
    this.step = step;
    this.write();
    this.loops.push(every(this.o.clock, this.o.flushMs ?? RUN_FLUSH_MS, step.flush.signal, () => this.flush(step)));
  }

  /** Keeps one masked line of `step` while it runs. A line after its end stays on the screen only. */
  log(step: string, line: string): void {
    if (this.step?.name === step) this.step.log.add(line);
  }

  /** Keeps the latest milestone of `step` while it runs, and writes the record within `progressMs`. */
  progress(step: string, milestone: StepProgress): void {
    const running = this.step;
    if (running?.name !== step) return;
    running.progress = milestone;
    if (running.progressDue === true) return;
    const wait = this.wroteAt + (this.o.progressMs ?? RUN_PROGRESS_MS) - this.o.clock.now();
    if (wait <= 0) {
      this.writeProgress(running);
      return;
    }
    running.progressDue = true;
    this.loops.push(
      after(this.o.clock, wait, running.flush.signal, () => {
        running.progressDue = false;
        this.writeProgress(running);
      }),
    );
  }

  /** Writes the record when `step` has a milestone that the record does not hold. */
  private writeProgress(step: RunningStep): void {
    if (this.takeProgress(step)) this.write();
  }

  /**
   * Writes the record with the final entry of the running step, then stores its new log lines.
   * The record goes first: a reader needs the end of the step more than its last log lines, and a
   * write that queues behind the log write can give way to the next record write.
   */
  stepEnded(): void {
    const step = this.endStep();
    this.write();
    if (step !== undefined) this.flushLog(step);
  }

  /** Stops the timers, writes the record and waits until every write ran. */
  async finish(): Promise<void> {
    this.closeStep();
    this.stop.abort();
    await Promise.all(this.loops);
    this.write();
    await this.queue.drain();
  }

  /** Stops the flush of the running step and puts its milestone in the record. The caller writes the record. */
  private endStep(): RunningStep | undefined {
    const step = this.step;
    if (step === undefined) return undefined;
    this.step = undefined;
    step.flush.abort();
    this.takeProgress(step);
    return step;
  }

  /** Ends the running step and stores its new log lines. */
  private closeStep(): void {
    const step = this.endStep();
    if (step !== undefined) this.flushLog(step);
  }

  /** Stores the new log lines of `step`, and writes the record when a new milestone came. */
  private flush(step: RunningStep): void {
    this.flushLog(step);
    this.writeProgress(step);
  }

  /** Puts the pending milestone of `step` in its record entry. True when there was one. */
  private takeProgress(step: RunningStep): boolean {
    const milestone = step.progress;
    if (milestone === undefined) return false;
    delete step.progress;
    const entry = this.o.record.steps.find((s) => s.name === step.name);
    if (entry !== undefined) entry.progress = milestone;
    return true;
  }

  /** Queues the record, with `heartbeatAt` now. */
  private write(): void {
    const { store, record, mask, clock } = this.o;
    record.heartbeatAt = clock.date().toISOString();
    this.wroteAt = clock.now();
    const copy = maskDeep(record, mask);
    this.queue.push('record', () => store.write(copy.environment, maskDeep(copy, mask)));
  }

  /** Queues the log of `step` when it has new lines. */
  private flushLog(step: RunningStep): void {
    const text = step.log.takeChanged();
    if (text === undefined) return;
    const { store, record, mask } = this.o;
    const masked = mask(text);
    this.queue.push(`log ${step.name}`, () => store.writeLog(record.environment, record.run, step.name, mask(masked)));
  }
}
