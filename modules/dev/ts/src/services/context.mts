// What every dev command gets from the CLI. Tests replace each outside effect.
import type { ModuleEnvFinder } from '@launchwrighthq/env';
import type { Clock, ResolveAppsOptions } from '@launchwrighthq/kernel';
import type { TunnelManager } from '@launchwrighthq/tunnel';
import type { ComposeRunner } from './compose.mts';
import type { GpuProbe } from './fleet-host.mts';
import type { PlannerLoader } from './fleet-planner.mts';
import type { FleetRunner } from './fleet-runner.mts';
import type { TreeWatcher } from './fleet-watch.mts';
import type { GitRunner } from './git-config.mts';
import type { HostFacts } from './host.mts';
import type { LockSpawner } from './sleep-lock.mts';
import type { LoadDb } from './migrations.mts';
import type { Checkout } from './project.mts';
import type { SupervisorOptions } from './supervisor.mts';
import type { SurfaceHost } from './surface-host.mts';

export interface DevContext extends Checkout {
  /** The machine-wide state folder: `ports.json`, `runs.json`. The CLI gives `~/.config/launchwright` or `LW_CONFIG_DIR`. */
  configDir: string;
  /** The env that surface processes start from. The CLI gives `process.env`. */
  env: Record<string, string | undefined>;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Aborts when `lw` gets SIGINT or SIGTERM. A run then drains. */
  signal: AbortSignal;
  /** The project config. Default: the default export of `launchwright.config.ts`. */
  config?: Record<string, unknown>;
  /** `docker compose`. Default: the real binary. */
  compose?: ComposeRunner;
  /** Loads @launchwrighthq/db for the migration gate. */
  loadDb?: LoadDb;
  /** The tunnel manager. Default: from config section `tunnel`. */
  tunnels?: (driver?: string) => TunnelManager;
  /** The bind check of the port registry. */
  isPortFree?: (port: number) => Promise<boolean>;
  /** Supervisor timings: backoff and the SIGKILL delay. */
  supervisor?: Pick<SupervisorOptions, 'backoff' | 'killAfterMs' | 'out'>;
  /** Sends a signal to another `lw` process (`lw stop`, `lw tunnel close`). Default: `process.kill`. */
  kill?: (pid: number, sig: NodeJS.Signals) => void;
  /** Runs the stop steps of `lw tunnel close --orphans` on Windows. Default: `surfaceHost` of the host platform. */
  surfaceHost?: SurfaceHost;
  /** The time `lw stop` and `--replace` wait for a run to exit. Default 30 s, and 300 s for `lw stop` of a run in fleet mode `local` or `rent`. */
  stopWaitMs?: number;
  /** The time the `drain` process of a fleet hook gets to end its pass on a stop before the release starts. Default 60 s. */
  controlStopMs?: number;
  /** The facts of this machine: WSL and the Windows drives. Default: `readHostFacts()`. */
  host?: HostFacts;
  /** Runs git for the git config of `dev.git` and the check of the log folder. Default: the real binary. */
  git?: GitRunner;
  /** Starts the sleep lock command. Default: `child_process.spawn`. */
  sleepLock?: LockSpawner;
  /** How often the run checks the rent marks for the sleep lock. Default 2 s. */
  rentPollMs?: number;
  /** The time source of the waits and the timestamps. Default: `systemClock`. */
  clock?: Clock;
  /** Changes of the env file inside this time give one reload. Default 300 ms. */
  envDebounceMs?: number;
  /** Finds the env.toml of a module of an app. Default: `findModuleEnv` through `node_modules`. */
  moduleEnv?: ModuleEnvFinder;
  /**
   * Calls the listener on each SIGHUP of the run, the signal of `lw dev restart` and `lw dev reload`,
   * and gives the call that removes it. Default: `process.on('SIGHUP')`.
   */
  hangups?: (listener: () => void) => () => void;
  /** The `hasPackage` rule of the default app `modules`. The CLI gives its catalogue rule. Default: `modulePackages`. */
  appPackages?: ResolveAppsOptions;
  /** The host name and the GPU of this machine for the fleet. Default: `nvidia-smi` and `docker info`. */
  gpuProbe?: GpuProbe;
  /** Runs the fleet hook commands and the publish of the code watch. Default: `uv run --no-sync`. */
  fleetRunner?: FleetRunner;
  /** Loads the planner of a fleet hook (`[contributes.dev_fleet] planner`). Default: `importPlanner` from the project root. */
  fleetPlanner?: PlannerLoader;
  /** Watches the code paths of the code watch targets. Default: a recursive `fs.watch`. */
  watchTree?: TreeWatcher;
}
