import { open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { pathKind, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { type DaemonProbe, type DaemonProcess, type HeldDaemon, startDaemon } from './daemon.mts';
import { addCommand, type InstanceRef, missingInstance } from './instance.mts';
import type { Platform } from './platform.mts';
import { runTool, type Stream, type ToolSpec } from './process.mts';
import { isRunning, parseStatus, type TailscaleStatus } from './tailscale.mts';

/** The driver keys that the two binaries of an instance need. `tailscaleConfig` gives them. */
export interface TailnetToolSettings {
  binary: string;
  daemonBinary: string;
  timeoutMs: number;
  daemonTimeoutMs: number;
  killGraceMs: number;
  exitDrainMs: number;
  env: Record<string, string>;
}

/** The options of one `tailscale` call. */
export interface CliOptions {
  /** The budget of the call. Default: driver key `timeoutMs`. */
  timeoutMs?: number;
  /** Arguments that no error may hold, such as an auth key. */
  secrets?: string[];
  /** Gets each output line as it arrives, such as the login link of `tailscale up`. */
  onLine?: (line: string, stream: Stream) => void;
}

/** The two binaries of a tailnet. A test gives stubs. */
export interface TailnetTools {
  /** Runs `tailscale [--socket <endpoint>] <args>` to its end and resolves with its stdout. */
  cli(endpoint: string | undefined, args: string[], opts?: CliOptions): Promise<string>;
  /** Starts the tailscaled of `ref` and resolves when `probe` says `ready`. */
  daemon(ref: InstanceRef, probe: DaemonProbe): Promise<DaemonProcess>;
}

/**
 * The arguments of the user-space tailscaled of an instance. On Windows a daemon that is not the
 * Tailscale service needs `--windows-mode=dev` to listen on a pipe outside the administrator prefix.
 */
export function daemonArgs(ref: InstanceRef, platform?: Platform): string[] {
  const args = ['--tun=userspace-networking', `--statedir=${ref.stateDir}`, `--socket=${ref.endpoint}`, '--port=0'];
  return platform === 'win32' ? [...args, '--windows-mode=dev'] : args;
}

/** The tools that run the real binaries of `cfg` on `platform`. */
export function tailnetTools(cfg: TailnetToolSettings, platform: Platform, clock?: Clock): TailnetTools {
  const base = { driver: 'tailscale', env: cfg.env, platform, killGraceMs: cfg.killGraceMs, exitDrainMs: cfg.exitDrainMs };
  return {
    cli(endpoint, args, opts = {}) {
      const spec: ToolSpec = { ...base, binary: cfg.binary, args: endpoint === undefined ? args : ['--socket', endpoint, ...args], timeoutMs: opts.timeoutMs ?? cfg.timeoutMs };
      if (opts.secrets) spec.secrets = opts.secrets;
      if (opts.onLine) spec.onLine = opts.onLine;
      return runTool(spec);
    },
    daemon(ref, probe) {
      return startDaemon({ ...base, binary: cfg.daemonBinary, binaryKey: 'daemonBinary', args: daemonArgs(ref, platform), timeoutMs: cfg.daemonTimeoutMs }, probe, clock);
    },
  };
}

/** The status of the tailscaled at `endpoint`, or undefined when no daemon answers there. */
export async function daemonStatus(tools: TailnetTools, endpoint: string, driver = 'tailscale'): Promise<TailscaleStatus | undefined> {
  let out: string;
  try {
    out = await tools.cli(endpoint, ['status', '--json']);
  } catch (err) {
    // The CLI exits with an error code when it cannot connect. Each other error goes up.
    if (err instanceof LaunchwrightError && err.code === 'tunnel.command.failed') return undefined;
    throw err;
  }
  return parseStatus(out, driver);
}

/** The backend states that only a login changes. A wait for `Running` would never end. */
const LOGGED_OUT = new Set(['NeedsLogin', 'NeedsMachineAuth', 'Stopped']);

/** The `tunnel.tailscale.down` error of an instance whose node is not logged in. */
export function loggedOut(driver: string, ref: InstanceRef, state: string): LaunchwrightError {
  return new LaunchwrightError('tunnel.tailscale.down', `${driver}: the dev tailnet instance ${ref.name} is not connected (state ${state}): run "${addCommand(ref.name)}".`, {
    context: { driver, instance: ref.name, state },
  });
}

/** `running` waits for backend state `Running`. `answers` waits only until the daemon takes a call. */
export type DaemonGoal = 'running' | 'answers';

export interface EnsureDaemonOptions {
  platform: Platform;
  goal: DaemonGoal;
  /** The driver name, for messages. Default `tailscale`. */
  driver?: string;
  /** The time to wait for another process that starts the daemon of the instance. Default `START_LOCK_WAIT_MS`. */
  lockWaitMs?: number;
  /** The time source of that wait. Default: `systemClock`. */
  clock?: Clock;
}

/** The lock file in the state folder: one process at a time checks for a daemon, starts one and writes its pid file. */
export const START_LOCK = 'lw-daemon.lock';
/** The wait for the start lock: twice the default of driver key `daemonTimeoutMs`, the longest start of the holder. */
export const START_LOCK_WAIT_MS = 60_000;
const START_LOCK_POLL_MS = 100;

/** True while a process with this pid runs. EPERM means it runs as another user. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
    if ((err as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw err;
  }
}

/** Takes the start lock of `ref`. A lock of a process that no longer runs is removed. Throws `tunnel.tailscale.busy` past `waitMs`. */
async function takeStartLock(ref: InstanceRef, driver: string, waitMs: number, clock: Clock): Promise<string> {
  const path = join(ref.stateDir, START_LOCK);
  const until = clock.now() + waitMs;
  for (;;) {
    try {
      const handle = await open(path, 'wx', 0o600);
      try {
        await handle.writeFile(`${process.pid}\n`);
      } finally {
        await handle.close();
      }
      return path;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw new LaunchwrightError('tunnel.tailscale.socket', `${driver}: cannot create ${path}.`, { cause: err, context: { driver, instance: ref.name } });
    }
    const holder = Number((await readTextOrNull(path))?.trim());
    if (Number.isInteger(holder) && holder > 0 && !pidAlive(holder)) {
      await rm(path, { force: true });
      continue;
    }
    if (clock.now() > until) {
      throw new LaunchwrightError('tunnel.tailscale.busy', `${driver}: pid ${holder} still starts the daemon of instance ${ref.name} after ${waitMs} ms. Try again, or remove ${path} when that process does not run.`, {
        context: { driver, instance: ref.name, path },
      });
    }
    await clock.sleep(START_LOCK_POLL_MS);
  }
}

/** A daemon in use. `owner` is `ours` when this call started it, and `stop()` then ends it. */
export interface InstanceDaemon extends HeldDaemon {
  owner: 'ours' | 'external';
}

async function hasStateDir(ref: InstanceRef): Promise<boolean> {
  return (await pathKind(ref.stateDir)) === 'dir';
}

/**
 * Gives the tailscaled of an instance. A daemon that answers on the endpoint stays in use, and
 * `stop()` leaves it up. With a state folder and no daemon, this starts one. With no state
 * folder it throws `tunnel.tailscale.socket`. A node that is not logged in throws
 * `tunnel.tailscale.down` when the goal is `running`. The start lock covers the check, the start
 * and the pid file, so two processes never start two daemons on one state folder.
 */
export async function ensureDaemon(ref: InstanceRef, tools: TailnetTools, opts: EnsureDaemonOptions): Promise<InstanceDaemon> {
  const driver = opts.driver ?? 'tailscale';
  const hasState = await hasStateDir(ref);
  // A Unix socket lives in the state folder, so no folder means no daemon. A named pipe does not.
  if (!hasState && opts.platform !== 'win32') throw missingInstance(driver, ref);
  if ((await daemonStatus(tools, ref.endpoint, driver)) !== undefined) return externalDaemon();
  if (!hasState) throw missingInstance(driver, ref);
  const lock = await takeStartLock(ref, driver, opts.lockWaitMs ?? START_LOCK_WAIT_MS, opts.clock ?? systemClock);
  try {
    // Another process may have started the daemon while this one waited for the lock.
    if ((await daemonStatus(tools, ref.endpoint, driver)) !== undefined) return externalDaemon();
    return await startInstanceDaemon(ref, tools, opts, driver);
  } finally {
    await rm(lock, { force: true });
  }
}

function externalDaemon(): InstanceDaemon {
  return { owner: 'external', pid: undefined, stop: async () => undefined };
}

/** Starts the daemon of `ref` and writes its pid file. The caller holds the start lock. */
async function startInstanceDaemon(ref: InstanceRef, tools: TailnetTools, opts: EnsureDaemonOptions, driver: string): Promise<InstanceDaemon> {
  await rm(ref.pidFile, { force: true });
  const proc = await tools.daemon(ref, async () => {
    const status = await daemonStatus(tools, ref.endpoint, driver);
    if (status === undefined) return 'wait';
    if (opts.goal === 'answers' || isRunning(status)) return 'ready';
    if (LOGGED_OUT.has(status.state)) throw loggedOut(driver, ref, status.state);
    return 'wait';
  });
  try {
    await writeFile(ref.pidFile, `${proc.pid}\n`, { mode: 0o600 });
  } catch (err) {
    await proc.stop();
    throw new LaunchwrightError('tunnel.tailscale.socket', `${driver}: cannot write ${ref.pidFile}.`, { cause: err, context: { driver, instance: ref.name } });
  }
  // The flag is set before each later reader of `exit` runs, so a tunnel that ends with the
  // daemon sees it gone and sends no call to it. `ended` comes only after the output closes.
  let exited = false;
  void proc.exit.then(() => {
    exited = true;
  });
  return {
    owner: 'ours',
    pid: proc.pid,
    exit: proc.exit,
    gone: () => exited || proc.ended,
    stop: async () => {
      try {
        await proc.stop();
      } finally {
        await rm(ref.pidFile, { force: true });
      }
    },
  };
}
