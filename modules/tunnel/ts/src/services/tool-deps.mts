import type { HostFacts } from './host.mts';
import type { ReadinessDeps } from './readiness.mts';
import type { HandlerTarget } from './serve-handler.mts';

/** The second constructor argument of each tool driver. */
export interface ToolDriverDeps {
  readiness?: ReadinessDeps;
  /** Gets the line of a public tunnel at each open. Default: a line on stderr. */
  warn?: (line: string) => void;
  /** The platform, the env and the home of the machine. The provider and each command read them at their edge with `hostFacts()`. */
  host: HostFacts;
  /** True when a program listens at the target of a Serve handler (`tailscale` only). Default: a TCP connect. */
  listens?: (target: HandlerTarget) => Promise<boolean>;
}
