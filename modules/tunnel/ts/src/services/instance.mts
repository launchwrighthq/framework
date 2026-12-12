import { stat } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { daemonPidFile, instanceEndpoint, instanceStateDir, type Platform } from './platform.mts';

/** A dev tailnet instance name: the first part of the host name of the instance. */
export const INSTANCE_NAME = /^[a-z0-9-]{1,30}$/;

/**
 * The folder with one folder per dev tailnet instance: `DEV_TAILNET_DIR`, else
 * `$XDG_STATE_HOME/dev-tailscale`, else `%LOCALAPPDATA%\dev-tailscale` on Windows and
 * `~/.local/state/dev-tailscale` on Linux and macOS. The caller gives the env, the home and the platform.
 */
export function devTailnetRoot(env: Record<string, string | undefined>, home: string, platform: Platform): string {
  if (env.DEV_TAILNET_DIR) return env.DEV_TAILNET_DIR;
  if (platform === 'win32' && !env.XDG_STATE_HOME) return win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'dev-tailscale');
  const path = platform === 'win32' ? win32 : posix;
  return path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'dev-tailscale');
}

/** Throws `tunnel.tailscale.instance` for a name outside `INSTANCE_NAME`. */
export function checkInstanceName(driver: string, name: string): void {
  if (!INSTANCE_NAME.test(name)) {
    throw new LaunchwrightError('tunnel.tailscale.instance', `${driver}: the instance name "${name}" must match ${INSTANCE_NAME.source}.`, {
      context: { driver, instance: name },
    });
  }
}

/** The socket of instance `name` on Linux and macOS: `<root>/<name>/tailscaled.sock`. Throws `tunnel.tailscale.instance` for a bad name. */
export function instanceSocket(driver: string, name: string, root: string): string {
  checkInstanceName(driver, name);
  return instanceEndpoint('linux', root, name, '');
}

/** The paths of one instance on one platform. */
export interface InstanceRef {
  name: string;
  /** The state folder. An instance exists when this folder exists. */
  stateDir: string;
  /** The Unix socket or the named pipe of its tailscaled. */
  endpoint: string;
  /** The file with the pid of a tailscaled that `lw` started. */
  pidFile: string;
}

/** Where the instances of a machine live. */
export interface InstancePlace {
  platform: Platform;
  /** The folder of `devTailnetRoot`, or driver key `tailnetDir`. */
  root: string;
  /** The named pipe prefix. Only Windows reads it. */
  pipePrefix: string;
}

/** The paths of instance `name`. Throws `tunnel.tailscale.instance` for a bad name. */
export function instanceRef(place: InstancePlace, name: string, driver = 'tailscale'): InstanceRef {
  checkInstanceName(driver, name);
  return {
    name,
    stateDir: instanceStateDir(place.platform, place.root, name),
    endpoint: instanceEndpoint(place.platform, place.root, name, place.pipePrefix),
    pidFile: daemonPidFile(place.platform, place.root, name),
  };
}

/** The command that makes instance `name`. Each message about a missing or logged-out instance names it. `command` is the tailnet command, such as `lw-tailnet`. */
export function addCommand(name: string, command = 'lw dev tailnet'): string {
  return `${command} add ${name}`;
}

/**
 * The `tunnel.tailscale.socket` error of an instance with no state folder. No other driver opens
 * in its place: a fallback to a public tunnel would publish the dev server. The fix names `command add`.
 */
export function missingInstance(driver: string, ref: InstanceRef, command?: string): LaunchwrightError {
  return new LaunchwrightError('tunnel.tailscale.socket', `${driver}: no dev tailnet instance ${ref.name} at ${ref.stateDir}: run "${addCommand(ref.name, command)}".`, {
    context: { driver, instance: ref.name, stateDir: ref.stateDir, socket: ref.endpoint },
  });
}

/** Throws `tunnel.tailscale.socket` when nothing is at the Unix socket `socket` that the caller named. */
export async function requireSocket(driver: string, socket: string): Promise<void> {
  try {
    await stat(socket);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new LaunchwrightError('tunnel.tailscale.socket', `${driver}: cannot read the tailscaled socket ${socket}.`, { cause: err, context: { driver, socket } });
    }
    throw new LaunchwrightError('tunnel.tailscale.socket', `${driver}: no tailscaled socket at ${socket}: start the tailscaled of that socket.`, {
      context: { driver, socket },
    });
  }
}
