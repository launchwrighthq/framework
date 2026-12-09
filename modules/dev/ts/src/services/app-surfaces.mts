// The surfaces of the app processes (`<app>.<process>`) and of the module processes (`<module>.<name>`).
import { type AppsSource, LaunchwrightError, rendersDocuments, type ResolveAppsOptions, type ResolvedApp, resolveApps } from '@launchwrighthq/kernel';
import { type DevConfig, MAX_REPLICAS, type SurfaceConfig } from '../config.mts';
import type { ModuleProcess } from './module-processes.mts';

/**
 * The env variable that gives a node process the setting `http.forward.targets`, as JSON. A deploy
 * target gives its services the same name, and `forwardTargets` of @launchwrighthq/http reads it.
 */
export const FORWARD_TARGETS_ENV = 'LW_HTTP_FORWARD_TARGETS';

/** The env variable that marks a dev process. The kernel reads `LW_DEV=1` as `kernel.dev`. */
export const DEV_ENV = 'LW_DEV';

/** The default dev command of a `web` app process. It must match `defaultProcess` of the kernel. */
const WEB_DEV_COMMAND = 'vite --configLoader runner';

/** The app process behind a surface. */
export interface ProcessTarget {
  app: ResolvedApp;
  process: string;
  /** The copy number from 1, for a process with `count` over 1. The surface gets it as `LW_REPLICA`. */
  replica?: number;
}

/**
 * The surfaces of a project: the app processes, then the module processes, then
 * `dev.surfaces`, each in config order.
 * - `targets`: the app process of each app surface.
 * - `processes`: the module process of each module surface.
 * - `groups`: the surfaces of each app, each module, each surface with copies and each group of
 *   `dev.groups`, so a command can name one.
 * - `replicas`: the copy number from 1 of each copy surface `<surface>-<i>`.
 */
export interface ProjectSurfaces {
  surfaces: Record<string, SurfaceConfig>;
  targets: Record<string, ProcessTarget>;
  processes: Record<string, ModuleProcess>;
  groups: Record<string, string[]>;
  replicas: Record<string, number>;
}

/**
 * The apps of section `apps`. A config without the section has no app surfaces until `lw upgrade`
 * writes it. `opts.hasPackage` keeps a module out of the default `modules` of a runtime it has no
 * package for.
 */
export function devApps(config: Record<string, unknown>, opts: ResolveAppsOptions = {}): ResolvedApp[] {
  return config.apps === undefined ? [] : resolveApps(config as unknown as AppsSource, opts);
}

/**
 * The node app that renders web app `app` in dev, or undefined when the web app keeps its own
 * surface. A web app whose documents the server renders (`rendersDocuments` in project `root`:
 * SSR on, or the generated entries) is rendered by its `servedBy` app, when that app is one of
 * `apps`. Without `root`, only `ssr` decides.
 */
export function devRenderer(app: ResolvedApp, apps: readonly ResolvedApp[], root?: string): string | undefined {
  if (app.runtime !== 'web' || app.servedBy === undefined) return undefined;
  if (!(root === undefined ? app.ssr?.enabled === true : rendersDocuments(root, app, app.ssr))) return undefined;
  return apps.some((a) => a.name === app.servedBy && a.runtime === 'node') ? app.servedBy : undefined;
}

/**
 * The env of an app process surface on top of the env that every surface gets: `LW_DEV=1`, and
 * the forward targets as JSON for a `node` app. A surface with no app process gets none.
 */
export function appSurfaceEnv(target: ProcessTarget | undefined, forward: string): Record<string, string> {
  if (target === undefined) return {};
  return { [DEV_ENV]: '1', ...(target.app.runtime === 'node' ? { [FORWARD_TARGETS_ENV]: forward } : {}) };
}

function clash(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('dev.surface.clash', message, { context });
}

/**
 * One surface per process of `apps`, then one per module process, with the keys of
 * `dev.processes.<surface>`, then `dev.surfaces`. A process with `port: true` and no port of its
 * own gets the preferred port `dev.appPortBase`, then the next one. A `python` module process runs
 * with `uv run --no-sync` in the project root. `declared` holds every module process surface, also
 * one whose `when` is false.
 *
 * Copies: the count is `scale[<surface>]`, else `scale[<app or module>]`, else `count`
 * of `dev.processes`, of the process or of the `dev.surfaces` entry, else 1. A count over 1 gives
 * the surfaces `<surface>-1` to `-<count>`, one port each for a port surface, and `<surface>` names
 * them as a group. Throws `dev.surface.unknown` for a `dev.processes` entry that names no process,
 * `dev.replicas.unknown` for a `scale` name that is no surface, app or module, and
 * `dev.surface.clash` for an app or a `dev.surfaces` entry with the name of an app or a module.
 * The groups of `dev.groups` come last, with the errors of `configGroups`.
 *
 * A web app with SSR on, or on the generated entries of project `root` (`devRenderer`), whose
 * `servedBy` node app is one of `apps` gets no surface for its default process: the node app
 * renders it through Vite in middleware mode. Its group then names the surfaces of the node app,
 * so `lw dev <web app>` starts the node app.
 */
export function projectSurfaces(
  cfg: DevConfig,
  apps: ResolvedApp[],
  modules: ModuleProcess[] = [],
  declared: string[] = modules.map((m) => m.surface),
  scale: Record<string, number> = {},
  root?: string,
): ProjectSurfaces {
  const surfaces: Record<string, SurfaceConfig> = {};
  const targets: Record<string, ProcessTarget> = {};
  const processes: Record<string, ModuleProcess> = {};
  const groups: Record<string, string[]> = {};
  const replicas: Record<string, number> = {};
  const moduleNames = new Set(declared.map((d) => d.slice(0, d.indexOf('.'))));
  const rendered: Record<string, string> = {};
  let nextPort = cfg.appPortBase;
  /** Adds the copies of the surface `base` and gives their names. A port surface gets one port per copy. */
  const add = (group: string | undefined, base: string, surface: SurfaceConfig, count: number, wantsPort: boolean): string[] => {
    const n = scale[base] ?? (group === undefined ? undefined : scale[group]) ?? count;
    if (n > MAX_REPLICAS) {
      throw new LaunchwrightError('dev.replicas.count', `Surface ${base} has count ${n}, and a run takes ${MAX_REPLICAS} copies at most.`, { context: { surface: base, count: n } });
    }
    const names = n === 1 ? [base] : Array.from({ length: n }, (_, i) => `${base}-${i + 1}`);
    if (n > 1) groups[base] = names;
    names.forEach((name, i) => {
      const port = surface.port !== undefined ? surface.port + i : wantsPort ? nextPort++ : undefined;
      surfaces[name] = { ...surface, ...(port === undefined ? {} : { port }) };
      if (n > 1) replicas[name] = i + 1;
      if (group !== undefined) (groups[group] ??= []).push(name);
    });
    return names;
  };
  for (const app of apps) {
    if (Object.hasOwn(cfg.surfaces, app.name)) throw clash(`dev.surfaces.${app.name} has the name of app ${app.name}. Rename it, or set its keys in dev.processes.`, { surface: app.name });
    if (moduleNames.has(app.name)) throw clash(`App ${app.name} has the name of a module that declares dev processes. Rename the app.`, { surface: app.name });
    groups[app.name] = [];
    const renderer = devRenderer(app, apps, root);
    if (renderer !== undefined) rendered[app.name] = renderer;
    for (const p of app.processes) {
      if (renderer !== undefined && p.name === app.name && p.command === WEB_DEV_COMMAND) continue;
      const base = `${app.name}.${p.name}`;
      const keys = cfg.processes[base];
      const surface: SurfaceConfig = { cmd: p.command, cwd: app.path, envSlice: app.name, tunnel: 'never', webhook: false, optional: false, foreground: false, ...(keys as Partial<SurfaceConfig> | undefined) };
      add(app.name, base, surface, keys?.count ?? p.count ?? 1, p.port === true).forEach((name) => {
        targets[name] = { app, process: p.name, ...(replicas[name] === undefined ? {} : { replica: replicas[name] }) };
      });
    }
  }
  for (const [web, node] of Object.entries(rendered)) groups[web] = [...(groups[web] ?? []), ...(groups[node] ?? [])];
  for (const m of modules) {
    if (Object.hasOwn(cfg.surfaces, m.module)) throw clash(`dev.surfaces.${m.module} has the name of module ${m.module}, which declares dev processes. Rename it.`, { surface: m.module });
    const keys = cfg.processes[m.surface];
    const cmd = m.config.runtime === 'python' ? `uv run --no-sync ${m.config.command}` : m.config.command;
    const surface: SurfaceConfig = { cmd, cwd: '.', tunnel: m.tunnel, webhook: false, optional: m.config.optional, foreground: false, ...(keys as Partial<SurfaceConfig> | undefined) };
    for (const name of add(m.module, m.surface, surface, keys?.count ?? m.config.count ?? 1, m.config.port)) processes[name] = m;
  }
  const known = new Set([...apps.flatMap((a) => a.processes.map((p) => `${a.name}.${p.name}`)), ...declared]);
  const unknown = Object.keys(cfg.processes).filter((n) => !known.has(n));
  if (unknown.length > 0) {
    throw new LaunchwrightError('dev.surface.unknown', `dev.processes names ${unknown.join(', ')}, which no app or module process is. Processes: ${[...known].join(', ') || 'none'}.`, { context: { unknown } });
  }
  for (const [name, s] of Object.entries(cfg.surfaces)) add(undefined, name, s, s.count ?? 1, false);
  const scaled = Object.keys(scale).filter((n) => !Object.hasOwn(surfaces, n) && groups[n] === undefined);
  if (scaled.length > 0) {
    throw new LaunchwrightError('dev.replicas.unknown', `--scale names ${scaled.join(', ')}, which is no surface, app or module of this project. Surfaces: ${Object.keys(surfaces).join(', ') || 'none'}.`, { context: { unknown: scaled } });
  }
  const named = configGroups(cfg.groups, surfaces, groups, { apps: apps.map((a) => a.name), modules: moduleNames, declared: known });
  return { surfaces, targets, processes, groups: { ...groups, ...named }, replicas };
}

/**
 * The surfaces of each group of `dev.groups`. A member is a surface, an app, a module, an app or
 * module process, or a surface with copies; a declared module process whose `when` is false gives
 * no surface. Throws `dev.group.clash` for a group with the name of a surface, an app or a module,
 * and `dev.surface.unknown` for a member that names none of them.
 */
function configGroups(
  config: Record<string, string[]>,
  surfaces: Record<string, SurfaceConfig>,
  groups: Record<string, string[]>,
  names: { apps: string[]; modules: Set<string>; declared: Set<string> },
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const unknown: string[] = [];
  for (const [group, members] of Object.entries(config)) {
    const kind = names.apps.includes(group) ? 'app' : names.modules.has(group) ? 'module' : Object.hasOwn(surfaces, group) || groups[group] !== undefined ? 'surface' : undefined;
    if (kind !== undefined) {
      throw new LaunchwrightError('dev.group.clash', `dev.groups.${group} has the name of ${kind} ${group}. Rename the group.`, { context: { group, clash: kind } });
    }
    out[group] = [
      ...new Set(
        members.flatMap((m) => {
          if (Object.hasOwn(surfaces, m)) return [m];
          if (!names.declared.has(m) && groups[m] === undefined) unknown.push(`${group}: ${m}`);
          return groups[m] ?? [];
        }),
      ),
    ];
  }
  if (unknown.length > 0) {
    throw new LaunchwrightError('dev.surface.unknown', `dev.groups names ${unknown.join(', ')}, which is no surface, app or process. Surfaces: ${Object.keys(surfaces).join(', ') || 'none'}.`, { context: { unknown } });
  }
  return out;
}

/**
 * The setting `http.forward.targets` of a run: each app process surface of the
 * run that has a port, at `http://127.0.0.1:<port>`.
 */
export function forwardTargets(targets: Record<string, ProcessTarget>, names: string[], portOf: (name: string) => number | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const port = portOf(name);
    if (Object.hasOwn(targets, name) && port !== undefined) out[name] = `http://127.0.0.1:${port}`;
  }
  return out;
}
