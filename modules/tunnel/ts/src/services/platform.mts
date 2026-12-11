import { posix, win32 } from 'node:path';

/** The platforms with their own behavior. Each function here takes the name, so one host can check all three. */
export const PLATFORMS = ['linux', 'darwin', 'win32'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** The platform of a `process.platform` value. Each other POSIX system gets the behavior of `linux`. */
export function platformOf(name: string): Platform {
  return name === 'win32' || name === 'darwin' ? name : 'linux';
}

const pathOf = (platform: Platform): typeof posix => (platform === 'win32' ? win32 : posix);

/** The state folder of instance `instance`: `<root>/<instance>`, with the separator of the platform. */
export function instanceStateDir(platform: Platform, root: string, instance: string): string {
  return pathOf(platform).join(root, instance);
}

/**
 * The endpoint of the tailscaled of an instance: the Unix socket `<root>/<instance>/tailscaled.sock`
 * on Linux and macOS, and the named pipe `\\.\pipe\<pipePrefix><instance>` on Windows.
 */
export function instanceEndpoint(platform: Platform, root: string, instance: string, pipePrefix: string): string {
  if (platform === 'win32') return `\\\\.\\pipe\\${pipePrefix}${instance}`;
  return posix.join(root, instance, 'tailscaled.sock');
}

/** The file that holds the pid of a tailscaled that `lw` started, inside the state folder. */
export function daemonPidFile(platform: Platform, root: string, instance: string): string {
  return pathOf(platform).join(root, instance, 'lw-daemon.pid');
}

/** `ask` requests the stop. `force` ends the processes at once. */
export type StopStage = 'ask' | 'force';

/** One step of a stop: a signal to a pid (a negative pid is a process group), or a command to run. */
export type StopStep = { kind: 'signal'; pid: number; signal: 'SIGTERM' | 'SIGKILL' } | { kind: 'run'; file: string; args: string[] };

/**
 * The step that stops a tool and its child processes. Linux and macOS signal the process group
 * of `pid`. Windows has no process group signal, so `taskkill /T` walks the process tree.
 */
export function stopStep(platform: Platform, pid: number, stage: StopStage): StopStep {
  if (platform === 'win32') {
    return { kind: 'run', file: 'taskkill', args: ['/PID', String(pid), '/T', ...(stage === 'force' ? ['/F'] : [])] };
  }
  return { kind: 'signal', pid: -pid, signal: stage === 'force' ? 'SIGKILL' : 'SIGTERM' };
}

/**
 * The step for a tool when this process exits and cannot wait. Windows forces the stop: a console
 * program can ignore the request, and nothing would send the second step.
 */
export function exitStopStep(platform: Platform, pid: number): StopStep {
  return stopStep(platform, pid, platform === 'win32' ? 'force' : 'ask');
}

/**
 * The spawn options of a tool. Linux and macOS give it a process group of its own, so a signal
 * reaches its child processes. On Windows a detached child opens a console window, and `taskkill /T`
 * needs no group.
 */
export function toolSpawnOptions(platform: Platform): { detached: boolean; windowsHide: boolean } {
  return { detached: platform !== 'win32', windowsHide: true };
}
