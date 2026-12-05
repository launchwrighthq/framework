import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** A dev tailnet instance name: the first part of the host name of the instance. */
export const INSTANCE_NAME = /^[a-z0-9-]{1,30}$/;

/**
 * The folder with one folder per dev tailnet instance: `DEV_TAILNET_DIR`, else
 * `$XDG_STATE_HOME/dev-tailscale`, else `~/.local/state/dev-tailscale`.
 */
export function devTailnetRoot(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  if (env.DEV_TAILNET_DIR) return env.DEV_TAILNET_DIR;
  return join(env.XDG_STATE_HOME || join(home, '.local', 'state'), 'dev-tailscale');
}

/** The socket of instance `name`: `<root>/<name>/tailscaled.sock`. Throws `tunnel.tailscale.instance` for a bad name. */
export function instanceSocket(driver: string, name: string, root: string): string {
  if (!INSTANCE_NAME.test(name)) {
    throw new LaunchwrightError('tunnel.tailscale.instance', `${driver}: the instance name "${name}" must match ${INSTANCE_NAME.source}.`, {
      context: { driver, instance: name },
    });
  }
  return join(root, name, 'tailscaled.sock');
}

/**
 * Throws `tunnel.tailscale.socket` when nothing is at `socket`. The message names the path and the
 * instance to start. No other driver opens in its place: a fallback to a public
 * tunnel would publish the dev server.
 */
export async function requireSocket(driver: string, socket: string, instance: string | undefined): Promise<void> {
  try {
    await stat(socket);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new LaunchwrightError('tunnel.tailscale.socket', `${driver}: cannot read the tailscaled socket ${socket}.`, { cause: err, context: { driver, socket } });
    }
    const fix = instance === undefined ? 'start the tailscaled of that socket' : `start the tailscaled of instance ${instance}`;
    const what = instance === undefined ? 'no tailscaled socket' : `no dev tailnet instance ${instance}`;
    throw new LaunchwrightError('tunnel.tailscale.socket', `${driver}: ${what} at ${socket}: ${fix}.`, {
      context: { driver, socket, ...(instance === undefined ? {} : { instance }) },
    });
  }
}
