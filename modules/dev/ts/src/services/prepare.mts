// What a run starts: the surfaces and the services of every registration, read before anything starts.
import { envSelector } from '@launchwrighthq/env';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { DevConfig, DevDefaults } from '../config.mts';
import { contextApps } from './app-packages.mts';
import { type ProcessTarget, type ProjectSurfaces, projectSurfaces } from './app-surfaces.mts';
import { type ComposeService, pickServices, selectServices } from './compose.mts';
import type { DevContext } from './context.mts';
import { checkSharedDb } from './database.mts';
import type { DevOptions } from './dev.mts';
import { envFilePath, envName, readEnvFile } from './envfiles.mts';
import { fleetHooks, type PreparedFleet, prepareFleet } from './fleet.mts';
import { fleetMode } from './fleet-mode.mts';
import { projectModules } from './module-dev.mts';
import { type ModuleProcess, moduleProcesses } from './module-processes.mts';
import { parseDevConfig, projectConfig, projectName } from './project.mts';

/**
 * The options of a run with the flags of `dev.defaults`. A flag that `opts` gives replaces its
 * default, a list as a whole. Positional names or `--only` name the exact set, so they drop the
 * `only`, `with` and `without` defaults; `--with` and `--without` still apply.
 */
export function withDefaults(opts: DevOptions, d: DevDefaults): DevOptions {
  const given = (list: string[] | undefined): boolean => (list?.length ?? 0) > 0;
  const exact = given(opts.surfaces) || given(opts.only);
  return {
    ...opts,
    ...(d.only !== undefined && !exact ? { only: d.only } : {}),
    ...(d.with !== undefined && !exact && !given(opts.with) ? { with: d.with } : {}),
    ...(d.without !== undefined && !exact && !given(opts.without) ? { without: d.without } : {}),
    ...(d.tunnel !== undefined && opts.tunnel === undefined ? { tunnel: d.tunnel } : {}),
    ...(d.env !== undefined && opts.env === undefined ? { env: d.env } : {}),
  };
}

/**
 * The surfaces of a run, in config order. A name in `groups` (an app, a module or a group of `dev.groups`) stands for its
 * surfaces. A name in `services` picks a service, not a surface. Throws `dev.surface.unknown` or
 * `dev.surface.none`.
 */
export function selectSurfaces(cfg: DevConfig, opts: DevOptions, groups: Record<string, string[]> = {}, services: string[] = []): string[] {
  const all = Object.keys(cfg.surfaces);
  const isService = (n: string): boolean => services.includes(n) && !all.includes(n) && groups[n] === undefined;
  const expand = (list: string[] | undefined): string[] => (list ?? []).filter((n) => !isService(n)).flatMap((n) => (all.includes(n) ? [n] : (groups[n] ?? [n])));
  const only = [...expand(opts.surfaces), ...expand(opts.only)];
  const added = expand(opts.with);
  const removed = expand(opts.without);
  const unknown = [...only, ...added, ...removed].filter((n) => !all.includes(n));
  if (unknown.length > 0) {
    const names = Object.keys(groups);
    throw new LaunchwrightError('dev.surface.unknown', `Unknown surface ${unknown.join(', ')}. Surfaces: ${all.join(', ') || 'none'}.${names.length > 0 ? ` Apps and modules: ${names.join(', ')}.` : ''}`, { context: { unknown } });
  }
  const onlyGiven = (opts.surfaces?.length ?? 0) + (opts.only?.length ?? 0) > 0;
  const base = onlyGiven ? only : all.filter((n) => !cfg.surfaces[n]!.optional);
  const chosen = new Set([...base, ...added]);
  for (const n of removed) chosen.delete(n);
  const out = all.filter((n) => chosen.has(n));
  if (out.length === 0) throw new LaunchwrightError('dev.surface.none', 'No surface to run. Add dev.surfaces to launchwright.config.ts, or name one.');
  return out;
}

/**
 * The items of a run.
 * - `dev`: section `dev`, with the app and module process surfaces in `surfaces`.
 * - `targets`, `processes`: the app process of each app surface, the module process of each module surface.
 * - `services`: every service of the project, `picked`: the services that this run starts.
 * - `remoteDb`: the env file allows a database that is not on this machine (`dev.remoteDbKey`).
 * - `replicas`: the copy number of each copy surface `<surface>-<i>`.
 * - `selector`: the variable of `env.selector`. Each surface gets it and `LW_ENV`, both set to `env`.
 * - `fleet`: the GPU fleet of the run.
 * - `options`: the options of the run, with the flags of `dev.defaults`.
 */
export interface Prepared {
  config: Record<string, unknown>;
  dev: DevConfig;
  targets: Record<string, ProcessTarget>;
  processes: Record<string, ModuleProcess>;
  names: string[];
  replicas: Record<string, number>;
  env: string;
  selector: string;
  envFile: string;
  values: Record<string, string>;
  project: string;
  remoteDb: boolean;
  fleet: PreparedFleet;
  services: ComposeService[];
  picked: ComposeService[];
  options: DevOptions;
}

/**
 * The surfaces of the config for a command outside a run, such as `lw dev tunnel open`: the app
 * processes, `dev.surfaces` and the module processes of the default fleet mode. Starts nothing.
 */
export async function configSurfaces(ctx: DevContext, config: Record<string, unknown>, dev: DevConfig): Promise<ProjectSurfaces> {
  const modules = await projectModules(ctx.root, config);
  const { active, declared } = moduleProcesses(modules, { fleet: fleetMode(fleetHooks(modules).map((h) => h.module), {}, dev.fleet), config });
  return projectSurfaces(dev, await contextApps(ctx, config), active, declared, {}, ctx.root);
}

/** Reads the config, the module manifests and the env file, and picks the items of the run. Starts nothing. */
export async function prepare(ctx: DevContext, given: DevOptions): Promise<Prepared> {
  const config = await projectConfig(ctx);
  const parsed = parseDevConfig(config);
  const opts = withDefaults(given, parsed.defaults);
  const envFile = envFilePath(ctx.root, parsed.envFiles, opts.env);
  const values = await readEnvFile(envFile, opts.env !== undefined && opts.env !== 'local');
  const { remote } = checkSharedDb(config, values, envFile, parsed.remoteDbKey);
  const modules = await projectModules(ctx.root, config);
  const fleet = await prepareFleet(ctx, config, parsed.fleet, opts, remote, fleetHooks(modules));
  const { active, declared } = moduleProcesses(modules, { fleet: fleet.mode, config });
  const { surfaces, targets, processes, groups, replicas } = projectSurfaces(parsed, await contextApps(ctx, config), active, declared, opts.scale, ctx.root);
  const dev = { ...parsed, surfaces };
  const services = pickServices(config, dev, modules);
  const names = selectSurfaces(dev, opts, groups, services.map((s) => s.name));
  const picked = selectServices(services, opts, values);
  return { config, dev, targets, processes, names, replicas, env: envName(opts.env), selector: envSelector(config), envFile, values, project: projectName(dev, ctx), remoteDb: remote, fleet, services, picked, options: opts };
}
