// The facts of this machine that the dev tailnet reads: where its folders are, and who runs `lw`.
import { homedir, userInfo } from 'node:os';
import type { HostFacts as ToolHost, Platform } from '@launchwrighthq/tunnel';
import type { DevContext } from './context.mts';
import { systemGpuProbe } from './fleet-host.mts';
import { hostPlatform } from './host.mts';

/** What the tailnet services get about the machine. A command reads it once. Tests give their own. */
export interface TailnetHost {
  platform: Platform;
  /** The env that holds `DEV_TAILNET_DIR`, `XDG_STATE_HOME`, `LOCALAPPDATA`, `SUDO_ASKPASS` and `SystemRoot`. */
  env: Record<string, string | undefined>;
  home: string;
  /** The machine folder: it holds `tailnet.toml` and the files of local access. */
  machineDir: string;
  hostName: string;
  /** The Node binary that runs `lw`. */
  nodeBinary: string;
  /** The account of the developer. */
  user: string;
  /** True when the command has a terminal, so `sudo` can ask for the password there. */
  isTTY: boolean;
}

/** The facts of this machine for the context `c`. A command and a run call it at their edge. */
export function tailnetHost(c: Pick<DevContext, 'configDir' | 'env' | 'host' | 'gpuProbe'>): TailnetHost {
  return {
    platform: hostPlatform(c.host),
    env: c.env,
    home: homedir(),
    machineDir: c.configDir,
    hostName: (c.gpuProbe ?? systemGpuProbe).hostname(),
    nodeBinary: process.execPath,
    user: userInfo().username,
    isTTY: process.stdin.isTTY === true,
  };
}

/** The part of `host` that a tool driver of the tunnel module reads. */
export function toolHost(host: TailnetHost): ToolHost {
  return { platform: host.platform, env: host.env, home: host.home };
}
