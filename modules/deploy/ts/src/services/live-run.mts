// The live record and the step logs of one apply run, written to the run store while the run goes on.
import type { Clock } from '@launchwrighthq/kernel';
import { RUN_FLUSH_MS, RUN_HEARTBEAT_MS } from '../drivers/run-store/contract.mts';
import { LiveWriteQueue } from './live-queue.mts';
import { type Masker, maskDeep } from './mask.mts';
import type { RunRecord, RunStore } from './run-record.mts';
import { StepLogBuffer } from './step-log.mts';

/** The intervals of the live writes and the runs that a store keeps (config `deploy.runStore`). */
export interface LiveSettings {
  heartbeatMs: number;
  flushMs: number;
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
  err(line: string): void;
}

interface RunningStep {
  name: string;
  log: StepLogBuffer;
  flush: AbortController;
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
 * and the log of each step on each flush and at the step end. No call waits for the store.
 */
export class LiveRun {
  private readonly queue: LiveWriteQueue;
  private readonly stop = new AbortController();
  private readonly loops: Array<Promise<void>> = [];
  private step: RunningStep | undefined;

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
    this.endStep();
    const step: RunningStep = { name, log: new StepLogBuffer(), flush: new AbortController() };
    this.step = step;
    this.write();
    this.loops.push(every(this.o.clock, this.o.flushMs ?? RUN_FLUSH_MS, step.flush.signal, () => this.flushLog(step)));
  }

  /** Keeps one masked line of `step` while it runs. A line after its end stays on the screen only. */
  log(step: string, line: string): void {
    if (this.step?.name === step) this.step.log.add(line);
  }

  /** Stores the new lines of the running step and writes the record with its final entry. */
  stepEnded(): void {
    this.endStep();
    this.write();
  }

  /** Stops the timers, writes the record and waits until every write ran. */
  async finish(): Promise<void> {
    this.endStep();
    this.stop.abort();
    await Promise.all(this.loops);
    this.write();
    await this.queue.drain();
  }

  private endStep(): void {
    const step = this.step;
    if (step === undefined) return;
    this.step = undefined;
    step.flush.abort();
    this.flushLog(step);
  }

  /** Queues the record, with `heartbeatAt` now. */
  private write(): void {
    const { store, record, mask, clock } = this.o;
    record.heartbeatAt = clock.date().toISOString();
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
