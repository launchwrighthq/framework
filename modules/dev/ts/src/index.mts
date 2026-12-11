// The public API of @launchwrighthq/dev.
import { devCommand, restartCommand } from './commands/dev.command.mts';
import { logsCommand, psCommands, reloadCommand, statusCommand } from './commands/ps.command.mts';
import { servicesCommands } from './commands/services.command.mts';
import { tailnetCommands } from './commands/tailnet.command.mts';
import { tunnelCommands } from './commands/tunnel.command.mts';
import { type ContextFactory, type DevCommandSpec, OLD_NAME, subcommandWords } from './services/command.mts';

export { DEV_CONFIG } from './tokens.mts';
export {
  type BeforeConfig,
  beforeConfig,
  CODE_WATCH_DEBOUNCE_MS,
  DEFAULT_RELOAD_TIMEOUT_MS,
  devConfig,
  type DevLimits,
  devLimits,
  LOG_ROTATE_BYTES,
  MAX_REPLICAS,
  type ModuleFleetHook,
  moduleFleetHook,
  type DevConfig,
  type ProcessSurfaceConfig,
  processSurfaceConfig,
  SERVICE_KINDS,
  type ServiceConfig,
  serviceConfig,
  type ServiceKind,
  type SurfaceConfig,
  surfaceConfig,
  TUNNEL_MODES,
  type TunnelMode,
  WEBHOOK_PORTS,
} from './config.mts';
export { devProvider } from './provider.mts';
export { appSurfaceEnv, DEV_ENV, devApps, devRenderer, FORWARD_TARGETS_ENV, forwardTargets, type ProcessTarget, type ProjectSurfaces, projectSurfaces } from './services/app-surfaces.mts';
export { appModuleKeys, findModuleEnv, findModuleFile, type ModuleEnvFinder } from '@launchwrighthq/env';
export { contextApps, type ModuleManifestFinder, modulePackages } from './services/app-packages.mts';
export type { ContextFactory, DevCommandSpec } from './services/command.mts';
export { type BeforeOptions, type BeforeStep, runBefore } from './services/before.mts';
export { type BucketDeps, type ComposeRunner, type ComposeService, composeRunner, createBuckets, dockerCompose, isLoopback, pickServices, renderCompose, type RunnerResult, serviceEnv, Services, serviceSettings, wanted } from './services/compose.mts';
export { requestRestart, restartFile, restartTargets, takeRestartRequest, writeRestartRequest } from './services/restart.mts';
export { type HeldTunnel, REOPEN_BACKOFF, type TunnelWatchOptions, watchTunnels } from './services/tunnel-watch.mts';
export type { DevContext } from './services/context.mts';
export { checkSharedDb, ensureDatabase, runDatabaseUrl } from './services/database.mts';
export { checkWebhookPort, type DevOptions, parsePorts, runDev, selectSurfaces, tunnelEnv } from './services/dev.mts';
export { childEnv, envFilePath, envName, parseEnvText, readEnvFile, SliceDir, surfaceValues } from './services/envfiles.mts';
export { applyGitConfig, type GitRunner, gitRunner, runGit } from './services/git-config.mts';
export { FLEET_MODES, type FleetMode, fleetMode, type FleetOptions, MAX_RENT, parseFleet, parseRent, rentCounts } from './services/fleet-mode.mts';
export { devEnvironment, type GpuProbe, type LocalGpu, localGpu, machineName, parseNvidiaSmi, systemGpuProbe } from './services/fleet-host.mts';
export { type FleetHost, fleetHosts, type FleetRunner, fleetRunner, hookArgv, parseHosts, releaseFleet, type RunFleetHook, uvFleetRunner } from './services/fleet-runner.mts';
export { type FleetCodeWatch, type FleetPlanInput, type FleetPlanner, type FleetRun, importPlanner, type PlannerLoader } from './services/fleet-planner.mts';
export { CodeWatch, type CodeWatchOptions, fsTreeWatcher, type TreeWatcher, type WatchPaths } from './services/fleet-watch.mts';
export { type HostFacts, hostPlatform, isWsl, POLLING_ENV, type PollingMode, readHostFacts, watchPolling, windowsMount } from './services/host.mts';
export { inhibitCommand, type LockProcess, type LockSpawner, SleepLock, type SleepLockOptions, spawnLock } from './services/sleep-lock.mts';
export { type GateOptions, loadDb, type LoadDb, migrationGate } from './services/migrations.mts';
export { isPortFree, type PortLease, PortRegistry, type PortRequest, portsFile } from './services/ports.mts';
export { type Checkout, loadProjectConfig, parseDevConfig, PROJECT_FILE, projectConfig, projectName } from './services/project.mts';
export { checkoutRuns, claimRun, newNonce, pidFile, readRun, releaseRun, runAlive, type RunFleet, type RunRecord, RunRegistry, type RunSurface, scanCheckout, stopRun, toolAlive, type TunnelHolder, type TunnelTool } from './services/runs.mts';
export { Backoff, type BackoffOptions, DEFAULT_BACKOFF, type ProcessSpec, Supervisor, type SupervisorOptions, type SurfaceState, type SurfaceStatus, terminalOut } from './services/supervisor.mts';
export { followLogs, type FollowOptions, type LogLine, loggedSurfaces, pickLogs, tailLogs } from './services/log-reader.mts';
export { reloadRun, type ReloadPlan } from './services/reload.mts';
export { type ReloadRequest, requestReload, type ReloadResult, takeReloadRequest, writeReloadResult } from './services/reload-request.mts';
export { parseScale, standsFor } from './services/replicas.mts';
export { logFile, logsDir, logsTracked, SurfaceLogs, type SurfaceLogsOptions } from './services/surface-logs.mts';
export { type TunnelMachine, tunnelManager, type TunnelRecord, TunnelState } from './services/tunnels.mts';
export { checkNgrokLimit, type ConsumerKeys, consumerDriver, type DriverChoice, type DriverRule, type DriverSource } from './services/tunnel-driver.mts';
export type { FleetJoin } from './services/fleet-tailnet.mts';
export { askRun, type RunRequest, watchRunRequests } from './services/run-requests.mts';
export { type SurfaceHost, surfaceHost } from './services/surface-host.mts';
export type { TailnetDepsFactory } from './commands/tailnet.command.mts';
export type { AdminStepRunner, TailnetDeps } from './services/tailnet.mts';
export { type TailnetHost, tailnetHost } from './services/tailnet-host.mts';
export { watchFile, type WatchFileOptions } from './services/watch.mts';
export {
  checkoutId,
  defaultConfigDir,
  renderTestCompose,
  TEST_PROJECT,
  TEST_SERVICE_KINDS,
  type TestCheckout,
  testEnv,
  type TestPorts,
  type TestServiceKind,
  TestServices,
  type TestServicesOptions,
} from './services/test-services.mts';
export { renderTestImages, type TestImage, testImageServices } from './services/test-images.mts';

/**
 * Every command of the module, for `lw` to register: `dev`, then its subcommands
 * `dev <word> ...`, then the hidden old names `ps`, `stop`, `services *` and `tunnel *`. The
 * commands `dev tailnet *` have no old name. A new
 * subcommand joins `subcommands`, and `lw dev` then gives its word precedence over a surface name.
 */
export function devCommands(ctx: ContextFactory): DevCommandSpec[] {
  const subcommands = [...psCommands(ctx), statusCommand(ctx), reloadCommand(ctx), restartCommand(ctx), logsCommand(ctx), ...servicesCommands(ctx), ...tunnelCommands(ctx), ...tailnetCommands(ctx)];
  const oldNames = [...psCommands(ctx, OLD_NAME), ...servicesCommands(ctx, OLD_NAME), ...tunnelCommands(ctx, OLD_NAME)];
  return [devCommand(ctx, subcommandWords(subcommands)), ...subcommands, ...oldNames];
}
