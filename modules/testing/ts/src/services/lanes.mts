// The lane of a test run: the lowest number from 0 that no other run of the checkout
// holds. The lock `<checkout>/.lw/lanes/<n>.lock` holds the pid of the run. `LW_TEST_LANE` gives the
// lane to the runners, and the test database names of a lane from 1 differ from those of lane 0.
import { readFileSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pidAlive } from './process.mts';
import { ancestorWith } from './tiers.mts';

export interface LaneOptions {
  /** The folder of the lane locks: `laneDir(checkout)`. */
  dir: string;
  /** The pid that the lock holds. Default: this process. */
  pid?: number;
  /** True while the process `pid` runs. Default: `pidAlive`. */
  alive?: (pid: number) => boolean;
}

export interface Lane {
  readonly number: number;
  /** Removes the lock. A second call does nothing. */
  release(): void;
}

/** The folder of the lane locks of a checkout. */
export function laneDir(checkout: string): string {
  return join(checkout, '.lw', 'lanes');
}

/** Creates `path` with the pid, or gives false when the file exists. */
function create(path: string, pid: number): boolean {
  try {
    writeFileSync(path, String(pid), { flag: 'wx' });
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw new LaunchwrightError('testing.lane', `Cannot create the lane lock ${path}.`, { cause, context: { path } });
  }
}

/** The pid in the lock: undefined when the file is gone, null when its holder writes it right now. */
function holder(path: string): number | null | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new LaunchwrightError('testing.lane', `Cannot read the lane lock ${path}.`, { cause, context: { path } });
  }
  const pid = Number(text);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

/**
 * Takes lane `n` when it is free or its holder ended. Only the holder of `<n>.takeover` removes a
 * stale lock, and every taker ends with an exclusive create, so two runs never share a lane. A run
 * that dies inside the takeover leaves `<n>.takeover`, and later runs skip that lane.
 */
function tryLane(dir: string, n: number, pid: number, alive: (pid: number) => boolean): boolean {
  const lock = join(dir, `${n}.lock`);
  if (create(lock, pid)) return true;
  const first = holder(lock);
  if (first === undefined) return create(lock, pid);
  if (first === null || alive(first)) return false;
  const takeover = join(dir, `${n}.takeover`);
  if (!create(takeover, pid)) return false;
  try {
    const again = holder(lock);
    if (again === null || (again !== undefined && alive(again))) return false;
    rmSync(lock, { force: true });
    return create(lock, pid);
  } finally {
    rmSync(takeover, { force: true });
  }
}

/** Takes the lowest free lane of the checkout whose lock folder is `opts.dir`. */
export function takeLane(opts: LaneOptions): Lane {
  const pid = opts.pid ?? process.pid;
  const alive = opts.alive ?? pidAlive;
  mkdirSync(opts.dir, { recursive: true });
  let n = 0;
  while (!tryLane(opts.dir, n, pid, alive)) n++;
  const lock = join(opts.dir, `${n}.lock`);
  return { number: n, release: () => rmSync(lock, { force: true }) };
}

export interface WithLaneOptions {
  /** The signals that the caller handles itself: `fn` then ends, and the lane goes back as it ends. */
  callerSignals?: NodeJS.Signals[];
}

/**
 * Runs `fn` while this process holds a lane of `dir`. The lane goes back when `fn` ends, also on a
 * throw. On SIGINT or SIGTERM the lane goes back, and the signal then ends the process as before,
 * except for a signal of `callerSignals`.
 */
export async function withLane<T>(dir: string, fn: (lane: number) => Promise<T>, opts: WithLaneOptions = {}): Promise<T> {
  const lane = takeLane({ dir });
  const signals = (['SIGINT', 'SIGTERM'] as const).filter((s) => !(opts.callerSignals ?? []).includes(s));
  const off = (): void => {
    for (const s of signals) process.off(s, onSignal);
  };
  function onSignal(signal: NodeJS.Signals): void {
    lane.release();
    off();
    process.kill(process.pid, signal);
  }
  for (const s of signals) process.once(s, onSignal);
  try {
    return await fn(lane.number);
  } finally {
    off();
    lane.release();
  }
}

/** The checkout of a run: `LW_TEST_CHECKOUT`, else the nearest folder with `.git` above `cwd`. */
export function runCheckout(env: Record<string, string | undefined> = process.env, cwd: string = process.cwd()): string {
  return env.LW_TEST_CHECKOUT || realpathSync(ancestorWith(cwd, '.git') ?? cwd);
}

/**
 * The lane of a runner that `lw test` did not start, such as a devbox step: with `LW_TEST_LANE`
 * unset, it takes a lane of the checkout (`runCheckout`), sets `LW_TEST_LANE` for the workers and
 * gives the lane back when the process exits. A run that the process does not survive leaves a
 * stale lock, which the next run takes over.
 */
export function runnerLane(env: Record<string, string | undefined> = process.env, cwd: string = process.cwd()): void {
  if (env.LW_TEST_LANE !== undefined && env.LW_TEST_LANE !== '') return;
  const lane = takeLane({ dir: laneDir(runCheckout(env, cwd)) });
  env.LW_TEST_LANE = String(lane.number);
  process.once('exit', lane.release);
}
