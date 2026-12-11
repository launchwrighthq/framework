// The facts of this machine that the dev tailnet reads, as `lw` knows them: the platform, the env,
// the config folder and the host name of the fleet.
import { systemTailnetDeps, type TailnetDeps, type TailnetHost, tailnetHostOf } from '@launchwrighthq/tunnel';
import type { DevContext } from './context.mts';
import { systemGpuProbe } from './fleet-host.mts';
import { hostPlatform } from './host.mts';

/** The facts of this machine for the context `c`. A command and a run call it at their edge. */
export function tailnetHost(c: Pick<DevContext, 'configDir' | 'env' | 'host' | 'gpuProbe'>): TailnetHost {
  return tailnetHostOf({ platform: hostPlatform(c.host), env: c.env, machineDir: c.configDir, hostName: (c.gpuProbe ?? systemGpuProbe).hostname() });
}

/** The outside effects of the tailnet verbs on this machine. */
export function systemTailnet(c: DevContext): TailnetDeps {
  return systemTailnetDeps(tailnetHost(c));
}
