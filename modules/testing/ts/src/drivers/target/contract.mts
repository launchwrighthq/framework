import type { Driver } from '@launchwrighthq/kernel';
import type { RunRecord } from '../../services/record.mts';

/** The version of the test target interface. A breaking change bumps it. */
export const TARGET_SPEC_VERSION = '1';

/**
 * Capabilities of a test target.
 * - `services`: the target gives Postgres, Redis, RabbitMQ and MinIO.
 * - `reports`: the target returns a run record.
 * - `isolated`: the run does not load this machine.
 * - `rented`: the target costs money per hour.
 */
export const TARGET_CAPABILITIES = ['services', 'reports', 'isolated', 'rented'] as const;
export type TargetCapability = (typeof TARGET_CAPABILITIES)[number];

export interface TargetRunOptions {
  /** The project root. */
  cwd: string;
  /** Each output line of the run, without the newline. The record line does not reach it. */
  onLine: (line: string) => void;
  /** Aborts when SIGTERM stops `lw test`. Only a target with `stops` reads it. */
  signal?: AbortSignal;
}

/**
 * The result of a run. `ran`: the tests ran, `code` is the exit code of `lw test` and the record
 * says why. `infra`: the target failed as infrastructure and gives no test result.
 */
export type TargetResult = { kind: 'ran'; code: number; record: RunRecord } | { kind: 'infra'; code: string; message: string };

/** The result of `exec`: the exit code of the command, or an infra failure of the target. */
export type ExecResult = { kind: 'ran'; code: number } | { kind: 'infra'; code: string; message: string };

/** A place where `lw test` runs. A remote target never falls back to this machine. */
export interface TestTarget extends Driver {
  /** Runs `lw test` with `args` (paths from the root, and no flag that names a place) on the target. Resolves for a red run too. */
  run(args: string[], opts: TargetRunOptions): Promise<TargetResult>;
  /** Runs one `bash -c` command on the target (`lw test exec`). A target without it cannot run a `ci.gate` step. */
  exec?(command: string, opts: TargetRunOptions): Promise<ExecResult>;
  /** Prints what `run` would run with `args`, and why (`lw test plan`). A target without it gets the plan of `lw test --direct`. */
  plan?(args: string[], opts: TargetRunOptions): Promise<ExecResult>;
  /** What the target takes from its config in a few words, for `lw test targets list`. Absent or empty: nothing to show. */
  detail?(): string;
  /**
   * True when `run` reads `opts.signal`: on abort it stops the run and resolves with the result of
   * the stop, such as a stopped record. Absent: SIGTERM ends `lw test` at once, as for any process.
   */
  readonly stops?: boolean;
}
