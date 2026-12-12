// The facts of this machine that the dev tailnet verbs read: where its folders are, and who runs them.
import { homedir, userInfo } from 'node:os';
import { posix, win32 } from 'node:path';
import type { HostFacts } from './host.mts';
import type { Platform } from './platform.mts';

/** What the tailnet verbs get about the machine. A command reads it once. Tests give their own. */
export interface TailnetHost {
  platform: Platform;
  /** The env that holds `DEV_TAILNET_DIR`, `XDG_STATE_HOME`, `LOCALAPPDATA`, `SUDO_ASKPASS` and `SystemRoot`. */
  env: Record<string, string | undefined>;
  home: string;
  /** The machine folder: it holds `tailnet.toml` and the files of local access. */
  machineDir: string;
  hostName: string;
  /** The Node binary that runs the command. */
  nodeBinary: string;
  /** The account of the developer. */
  user: string;
  /** True when the command has a terminal, so `sudo` can ask for the password there. */
  isTTY: boolean;
}

/**
 * The machine folder that `lw` and `lw-tailnet` share: `LW_CONFIG_DIR`, else
 * `$XDG_CONFIG_HOME/launchwright`, else `%LOCALAPPDATA%\launchwright` on Windows and
 * `~/.config/launchwright` on Linux and macOS.
 */
export function defaultMachineDir(env: Record<string, string | undefined>, home: string, platform: Platform): string {
  if (env.LW_CONFIG_DIR) return env.LW_CONFIG_DIR;
  if (platform === 'win32' && !env.XDG_CONFIG_HOME) return win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'launchwright');
  const { join } = platform === 'win32' ? win32 : posix;
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'launchwright');
}

/** The facts that a caller knows, with the facts of this process: home, account, Node binary and terminal. */
export function tailnetHostOf(known: Pick<TailnetHost, 'platform' | 'env' | 'machineDir' | 'hostName'>): TailnetHost {
  return { ...known, home: homedir(), nodeBinary: process.execPath, user: userInfo().username, isTTY: process.stdin.isTTY === true };
}

/** The part of `host` that a tool driver reads. */
export function toolHost(host: TailnetHost): HostFacts {
  return { platform: host.platform, env: host.env, home: host.home };
}
