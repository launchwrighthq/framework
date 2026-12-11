import { spawn } from 'node:child_process';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { childLines } from '@launchwrighthq/kernel/args';
import { toolSpawnOptions } from './platform.mts';
import { exitText, hiddenValues, LineTail, spawnError, ToolProcess, type ToolSpec, withTail, within } from './process.mts';

/** The pause between two probes of a daemon that starts. */
const DAEMON_POLL_MS = 250;

/** The time that the last output lines of a daemon get to arrive after it exits. */
const DAEMON_DRAIN_MS = 250;

/** Asks a daemon whether it is ready. A throw ends the wait with that error. */
export type DaemonProbe = () => Promise<'ready' | 'wait'>;

/** A daemon that this process started. */
export type DaemonProcess = Pick<ToolProcess, 'pid' | 'exit' | 'ended' | 'stop'>;

/** Resolves with the error when the daemon cannot start or exits. It never resolves while the daemon runs. */
function failure(spec: ToolSpec, child: ReturnType<typeof spawn>, proc: ToolProcess, tail: LineTail): Promise<LaunchwrightError> {
  return new Promise((resolve) => {
    child.once('error', (err) => resolve(spawnError(spec, err)));
    void proc.exit.then(async ({ code, signal }) => {
      await within(proc.closed, spec.exitDrainMs ?? DAEMON_DRAIN_MS);
      const message = withTail(`${spec.driver} daemon (${spec.binary}) exited with ${exitText(code, signal)} before it was ready.`, { stderr: tail.lines() });
      resolve(new LaunchwrightError('tunnel.exited', message, { context: { driver: spec.driver, binary: spec.binary, args: spec.args, code, signal, stderr: tail.lines() } }));
    });
  });
}

/** Probes until the daemon is ready. Throws the failure of the daemon, the error of the probe, or `tunnel.timeout`. */
async function waitReady(spec: ToolSpec, probe: DaemonProbe, failed: Promise<LaunchwrightError>, clock: Clock, tail: LineTail): Promise<void> {
  const started = clock.now();
  let fault: LaunchwrightError | undefined;
  void failed.then((err) => {
    fault = err;
  });
  for (;;) {
    // The probe runs to its end also when the daemon fails first, so no probe process stays behind.
    const step = await probe();
    if (fault !== undefined) throw fault;
    if (step === 'ready') return;
    if (clock.now() - started >= spec.timeoutMs) {
      const message = withTail(`${spec.driver} daemon (${spec.binary}) was not ready within ${spec.timeoutMs} ms.`, { stderr: tail.lines() });
      throw new LaunchwrightError('tunnel.timeout', message, { context: { driver: spec.driver, binary: spec.binary, args: spec.args, stderr: tail.lines() } });
    }
    const pause = new AbortController();
    // The abort only ends the pause when the daemon fails first, so its rejection is not an error.
    const slept = clock.sleep(DAEMON_POLL_MS, pause.signal).then(
      () => undefined,
      () => undefined,
    );
    const early = await Promise.race([slept, failed]);
    pause.abort();
    if (early !== undefined) throw early;
  }
}

/**
 * Starts a long-running daemon and resolves when `probe` says `ready`, at most `spec.timeoutMs`
 * later. Rejects with `tunnel.binary.missing`, `tunnel.exited`, `tunnel.timeout` or the error of
 * `probe`. The daemon and its child processes stop on every rejection.
 */
export async function startDaemon(spec: ToolSpec, probe: DaemonProbe, clock: Clock = systemClock): Promise<DaemonProcess> {
  const tail = new LineTail(hiddenValues(spec));
  const child = spawn(spec.binary, spec.args, {
    env: { ...process.env, ...spec.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    ...toolSpawnOptions(spec.platform),
  });
  const proc = new ToolProcess(child, spec);
  childLines(child, (line) => tail.push(line));
  try {
    await waitReady(spec, probe, failure(spec, child, proc, tail), clock, tail);
    return proc;
  } catch (err) {
    try {
      await proc.stop();
    } catch (stopErr) {
      if (!(err instanceof LaunchwrightError)) throw stopErr;
      throw new LaunchwrightError(err.code, err.message, { cause: stopErr, context: err.context });
    }
    throw err;
  }
}

/** One use of a daemon. `release()` stops the daemon after its last use, when `stop` exists. */
export interface DaemonLease {
  /** The pid of a daemon that this process started. Undefined for a daemon of another owner. */
  pid: number | undefined;
  /** Resolves when a daemon that this process started exits. */
  exit: Promise<unknown> | undefined;
  /** True after a daemon that this process started exited. */
  gone(): boolean;
  release(): Promise<void>;
}

/** What `DaemonLeases.acquire` gets from its `start`: the daemon in use, and how to stop it when it is ours. */
export interface HeldDaemon {
  pid: number | undefined;
  exit?: Promise<unknown> | undefined;
  gone?(): boolean;
  /** Stops the daemon. A daemon of another owner gets a function that does nothing. */
  stop(): Promise<void>;
}

interface Held {
  uses: number;
  daemon: Promise<HeldDaemon>;
}

/** The daemons in use, by endpoint. Two tunnels on one endpoint share one daemon, and the last release stops it. */
export class DaemonLeases {
  private readonly held = new Map<string, Held>();

  /** Takes one use of the daemon of `endpoint`. `start` runs when no use holds it. */
  async acquire(endpoint: string, start: () => Promise<HeldDaemon>): Promise<DaemonLease> {
    let entry = this.held.get(endpoint);
    if (entry === undefined) {
      entry = { uses: 0, daemon: start() };
      this.held.set(endpoint, entry);
    }
    const mine = entry;
    mine.uses += 1;
    let daemon: HeldDaemon;
    try {
      daemon = await mine.daemon;
    } catch (err) {
      mine.uses -= 1;
      if (this.held.get(endpoint) === mine) this.held.delete(endpoint);
      throw err;
    }
    // A daemon that exits by itself leaves the map, so the next use starts a new one.
    void daemon.exit?.then(() => {
      if (this.held.get(endpoint) === mine) this.held.delete(endpoint);
    });
    let released = false;
    return {
      pid: daemon.pid,
      exit: daemon.exit,
      gone: () => daemon.gone?.() ?? false,
      release: async () => {
        if (released) return;
        released = true;
        mine.uses -= 1;
        if (mine.uses > 0) return;
        if (this.held.get(endpoint) === mine) this.held.delete(endpoint);
        await daemon.stop();
      },
    };
  }
}
