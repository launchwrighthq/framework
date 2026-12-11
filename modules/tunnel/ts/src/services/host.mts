import { homedir } from 'node:os';
import { type Platform, platformOf } from './platform.mts';

/** The facts of the machine that a tool driver needs. A caller reads them once and passes them in. */
export interface HostFacts {
  platform: Platform;
  /** The env that holds `DEV_TAILNET_DIR`, `XDG_STATE_HOME` and `LOCALAPPDATA`. */
  env: Record<string, string | undefined>;
  home: string;
}

/** The facts of this process. The provider and each command call it at their edge. No other code of the module reads the process. */
export function hostFacts(): HostFacts {
  return { platform: platformOf(process.platform), env: process.env, home: homedir() };
}
