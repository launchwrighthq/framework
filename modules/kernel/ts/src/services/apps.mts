// The apps of a project: section `apps` of `launchwright.config.ts`.
import { z } from 'zod';
import { LaunchwrightError } from './errors.mts';

export const APP_RUNTIMES = ['node', 'python', 'web'] as const;
export type AppRuntime = (typeof APP_RUNTIMES)[number];

/** An app or process name: letters, digits and `-`. It names the env slice, the dev surface and the deploy service. */
export const APP_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

const processSchema = z.strictObject({
  command: z.string().trim().min(1),
  /** Ask the dev port registry for a port. */
  port: z.boolean().optional(),
  /** The queue lanes this process consumes. */
  lanes: z.array(z.string().min(1)).optional(),
  /** The number of copies of the process. `lw dev` starts each as `<app>.<process>-<i>`. Default 1. */
  count: z.number().int().min(1).optional(),
  /** The part of the app's modules that this process starts. Default: every module of the app. */
  modules: z.array(z.string().min(1)).optional(),
});

const ssrSchema = z.union([
  z.boolean(),
  z.strictObject({
    enabled: z.boolean().optional(),
    /** `shell` sends the client-rendered document after a render error, `error` the error page. */
    fallback: z.enum(['shell', 'error']).optional(),
    stream: z.boolean().optional(),
  }),
]);
export type SsrInput = z.input<typeof ssrSchema>;

const miniAppSchema = z.union([
  z.boolean(),
  z.strictObject({
    mount: z.string().regex(/^\/(?:.*\/)?$/, 'must start and end with /').optional(),
    ssr: ssrSchema.optional(),
  }),
]);

export const appSchema = z.strictObject({
  runtime: z.enum(APP_RUNTIMES),
  path: z.string().min(1).optional(),
  modules: z.array(z.string().min(1)).optional(),
  processes: z.record(z.string().regex(APP_NAME, 'must be letters, digits and -'), processSchema).optional(),
  /** A `web` app: the `node` app that serves its files. */
  servedBy: z.string().min(1).optional(),
  /** A `web` app: render each page on the server. Default on. */
  ssr: ssrSchema.optional(),
  /** A `web` app: also build and serve its Telegram Mini App. Default off. */
  miniApp: miniAppSchema.optional(),
});

export const appsSchema = z.record(z.string().regex(APP_NAME, 'must be letters, digits and -'), appSchema);
export type AppInput = z.input<typeof appSchema>;

/** Section `contract`: the folders that get the generated `tables.py` and the generated TS client. */
export const contractSchema = z.looseObject({ python: z.array(z.string().min(1)).optional(), ts: z.array(z.string().min(1)).optional() });

export interface AppProcess {
  name: string;
  command: string;
  port?: boolean | undefined;
  lanes?: string[] | undefined;
  count?: number | undefined;
  modules?: string[] | undefined;
  /** The modules that `requires` added to the listed `modules`. Absent when it added none. */
  added?: string[];
}

/** The SSR switch of a web app with every default filled in. A `fallback` left out stays undefined. */
export interface ResolvedSsr {
  enabled: boolean;
  fallback?: 'shell' | 'error';
  stream: boolean;
}

/** The Mini App of a web app: the path prefix it is served under and its own SSR switch. */
export interface ResolvedMiniApp {
  mount: string;
  ssr: ResolvedSsr;
}

export const DEFAULT_MINI_APP_MOUNT = '/tg/';

/** The SSR switch from its config value: absent or `true` is on, `false` is off. */
export function resolveSsr(value: SsrInput | undefined): ResolvedSsr {
  if (typeof value === 'boolean' || value === undefined) return { enabled: value ?? true, stream: true };
  return { enabled: value.enabled ?? true, stream: value.stream ?? true, ...(value.fallback === undefined ? {} : { fallback: value.fallback }) };
}

/** The Mini App of a web app, or undefined when `miniApp` is absent or false. Its `ssr` defaults to the app's. */
function resolveMiniApp(value: z.output<typeof miniAppSchema> | undefined, appSsr: ResolvedSsr): ResolvedMiniApp | undefined {
  if (value === undefined || value === false) return undefined;
  if (value === true) return { mount: DEFAULT_MINI_APP_MOUNT, ssr: appSsr };
  return { mount: value.mount ?? DEFAULT_MINI_APP_MOUNT, ssr: value.ssr === undefined ? appSsr : resolveSsr(value.ssr) };
}

/** One app with every default filled in. */
export interface ResolvedApp {
  name: string;
  runtime: AppRuntime;
  path: string;
  modules: string[];
  processes: AppProcess[];
  servedBy?: string;
  /** A `web` app only. */
  ssr?: ResolvedSsr;
  /** A `web` app with `miniApp` on only. */
  miniApp?: ResolvedMiniApp;
  /** The modules that `requires` added to the listed ones. Absent when it added none. */
  added?: string[];
}

/** The apps of a project with no `apps` section: the four apps of design 2.9.1. */
export const DEFAULT_APPS: Record<string, AppInput> = {
  api: { runtime: 'node', path: 'apps/api' },
  client: { runtime: 'web', path: 'apps/client', servedBy: 'api' },
  console: { runtime: 'web', path: 'apps/console', servedBy: 'api', ssr: false },
  ai: { runtime: 'python', path: 'apps/ai' },
};

/** The parts of a project config that the apps read. */
export interface AppsSource {
  modules?: Record<string, unknown>;
  apps?: Record<string, AppInput> | undefined;
}

export interface ResolveAppsOptions {
  /** True when module `m` has a package for `runtime`. Default: every module has one. */
  hasPackage?: (m: string, runtime: AppRuntime) => boolean;
  /** The modules that module `m` requires, from its manifest. Default: none. */
  requires?: (m: string) => readonly string[];
}

/**
 * `modules` and every module that one of them requires, transitively, in that order. A required
 * module joins only when `keep` accepts it, such as a module of the project with a package for
 * the runtime. `added` lists the modules that joined.
 */
export function closeOverRequires(modules: readonly string[], requires: (m: string) => readonly string[], keep: (m: string) => boolean): { modules: string[]; added: string[] } {
  const out = [...modules];
  for (let i = 0; i < out.length; i++) {
    for (const r of requires(out[i]!)) {
      if (r !== 'kernel' && !out.includes(r) && keep(r)) out.push(r);
    }
  }
  return { modules: out, added: out.slice(modules.length) };
}

/** The fields of an app and its processes that `processModules` reads. */
export interface ProcessModulesSource {
  modules?: readonly string[];
  processes?: readonly { name: string; modules?: readonly string[] | undefined }[];
}

/** The modules that process `process` of `app` starts: its own list, else the modules of the app. */
export function processModules(app: ProcessModulesSource, process?: string): string[] {
  const own = process === undefined ? undefined : app.processes?.find((p) => p.name === process)?.modules;
  return [...(own ?? app.modules ?? [])];
}

/** The default process of an app: one process named after the app, with the entry of its runtime. */
function defaultProcess(name: string, runtime: AppRuntime): AppProcess {
  if (runtime === 'node') return { name, command: 'node --import tsx src/main.mts', port: true };
  if (runtime === 'web') return { name, command: 'vite --configLoader runner', port: true };
  return { name, command: `python -m ${name.replaceAll('-', '_')}` };
}

/** One problem of the `apps` section. `key` is the config path, such as `apps.api.modules`. */
export interface AppFinding {
  key: string;
  message: string;
}

/**
 * The problems of the `apps` section that the config alone shows: a module that `modules` does
 * not hold, two apps with one path, a `servedBy` that names no `node` app, `ssr` or `miniApp` on
 * an app that is not `web`, and a web app with SSR on and no node app to render it.
 */
export function checkApps(project: AppsSource): AppFinding[] {
  const installed = new Set(Object.keys(project.modules ?? {}));
  const entries = Object.entries(project.apps ?? DEFAULT_APPS);
  const findings: AppFinding[] = [];
  const paths = new Map<string, string>();
  const nodeApps = entries.filter(([, a]) => a.runtime === 'node').map(([n]) => n);
  for (const [name, app] of entries) {
    for (const m of app.modules ?? []) {
      if (!installed.has(m) && m !== 'kernel') findings.push({ key: `apps.${name}.modules`, message: `app ${name} names module ${m}, which modules does not hold` });
    }
    const path = app.path ?? `apps/${name}`;
    const other = paths.get(path);
    if (other !== undefined) findings.push({ key: `apps.${name}.path`, message: `apps ${other} and ${name} share the path ${path}` });
    paths.set(path, name);
    if (app.servedBy !== undefined && !nodeApps.includes(app.servedBy)) findings.push({ key: `apps.${name}.servedBy`, message: `app ${name} is served by ${app.servedBy}, which is not a node app` });
    if (app.runtime === 'web' && app.servedBy === undefined && nodeApps.length > 1) findings.push({ key: `apps.${name}.servedBy`, message: `web app ${name} needs servedBy: the project has the node apps ${nodeApps.join(', ')}` });
    findings.push(...ssrFindings(name, app, nodeApps));
  }
  return findings;
}

/** The SSR problems of one app: the keys on an app that is not `web`, and SSR with no node app to render it. */
function ssrFindings(name: string, app: AppInput, nodeApps: readonly string[]): AppFinding[] {
  if (app.runtime !== 'web') {
    return (['ssr', 'miniApp'] as const)
      .filter((key) => app[key] !== undefined)
      .map((key) => ({ key: `apps.${name}.${key}`, message: `app ${name} sets ${key}, but ${key} applies to a web app only` }));
  }
  if (!resolveSsr(app.ssr).enabled || app.servedBy !== undefined || nodeApps.length > 0) return [];
  return [{ key: `apps.${name}.servedBy`, message: `web app ${name} renders on the server, and the project has no node app to serve it: add servedBy, or set ssr: false` }];
}

/**
 * The apps of the project, in config order, with the default path and process. A project with no
 * `apps` section gets `DEFAULT_APPS`. With `opts.requires`, each module list closes over
 * `requires` (`closeOverRequires`): a required module of the project with a package for the
 * runtime joins, and `added` names it. The `modules` of a process close the same way, inside
 * the modules of its app. Throws `kernel.apps.invalid` that names every finding of
 * `checkApps`, and a process module that the modules of its app do not hold.
 */
export function resolveApps(project: AppsSource, opts: ResolveAppsOptions = {}): ResolvedApp[] {
  const parsed = appsSchema.safeParse(project.apps ?? DEFAULT_APPS);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => `apps.${i.path.map(String).join('.')} ${i.message}`);
    throw new LaunchwrightError('kernel.apps.invalid', `The apps section is invalid: ${keys.join('; ')}`, { cause: parsed.error, context: { keys } });
  }
  const findings = checkApps({ ...project, apps: parsed.data });
  if (findings.length > 0) {
    throw new LaunchwrightError('kernel.apps.invalid', `The apps section is invalid: ${findings.map((f) => f.message).join('; ')}`, { context: { keys: findings.map((f) => f.key) } });
  }
  const installed = Object.keys(project.modules ?? {});
  const hasPackage = opts.hasPackage ?? (() => true);
  const requires = opts.requires ?? (() => []);
  const nodeApps = Object.entries(parsed.data).filter(([, a]) => a.runtime === 'node').map(([n]) => n);
  const apps = Object.entries(parsed.data).map(([name, app]): ResolvedApp => {
    const processes = app.processes === undefined ? [defaultProcess(name, app.runtime)] : Object.entries(app.processes).map(([p, v]) => ({ name: p, ...v }));
    const listed = app.modules ?? (app.runtime === 'web' ? [] : installed.filter((m) => hasPackage(m, app.runtime)));
    const { modules, added } = closeOverRequires(listed, requires, (m) => installed.includes(m) && hasPackage(m, app.runtime));
    const servedBy = app.runtime === 'web' ? (app.servedBy ?? nodeApps[0]) : undefined;
    return {
      name,
      runtime: app.runtime,
      path: app.path ?? `apps/${name}`,
      modules,
      processes: processes.map((p) => closeProcess(p, modules, requires)),
      ...(servedBy === undefined ? {} : { servedBy }),
      ...(app.runtime === 'web' ? webSwitches(app) : {}),
      ...(added.length === 0 ? {} : { added }),
    };
  });
  const outside = apps.flatMap((a) => a.processes.flatMap((p) => (p.modules ?? []).filter((m) => !a.modules.includes(m)).map((m) => ({ key: `apps.${a.name}.processes.${p.name}.modules`, m }))));
  if (outside.length > 0) {
    throw new LaunchwrightError('kernel.apps.invalid', `The apps section is invalid: ${outside.map((o) => `${o.key} names module ${o.m}, which its app does not hold`).join('; ')}`, {
      context: { keys: outside.map((o) => o.key) },
    });
  }
  return apps;
}

/** The `ssr` and `miniApp` of a web app with their defaults. */
function webSwitches(app: z.output<typeof appSchema>): Pick<ResolvedApp, 'ssr' | 'miniApp'> {
  const ssr = resolveSsr(app.ssr);
  const miniApp = resolveMiniApp(app.miniApp, ssr);
  return { ssr, ...(miniApp === undefined ? {} : { miniApp }) };
}

/** `process` with its own `modules` closed over `requires`, keeping only modules of `appModules`. */
function closeProcess(process: AppProcess, appModules: readonly string[], requires: (m: string) => readonly string[]): AppProcess {
  if (process.modules === undefined) return process;
  const { modules, added } = closeOverRequires(process.modules, requires, (m) => appModules.includes(m));
  return { ...process, modules, ...(added.length === 0 ? {} : { added }) };
}

/** The app named `name`. Throws `kernel.apps.unknown` that names the apps. */
export function resolveApp(project: AppsSource, name: string, opts: ResolveAppsOptions = {}): ResolvedApp {
  const apps = resolveApps(project, opts);
  const app = apps.find((a) => a.name === name);
  if (app === undefined) throw new LaunchwrightError('kernel.apps.unknown', `The project has no app "${name}". Apps: ${apps.map((a) => a.name).join(', ')}.`, { context: { app: name } });
  return app;
}

/**
 * The apps of config section `apps`, which `projectSections` fills. Sections with no `apps` (a
 * test or a hand-built config) give the default apps with no modules.
 */
export function sectionApps(sections: Record<string, unknown>): ResolvedApp[] {
  return Array.isArray(sections.apps) ? (sections.apps as ResolvedApp[]) : resolveApps({});
}

/** The apps of an app's config store: section `apps`, else the default apps with no modules. */
export function storeApps(store: { section<T>(name: string): T }): ResolvedApp[] {
  try {
    return sectionApps({ apps: store.section<unknown>('apps') });
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return resolveApps({});
    throw err;
  }
}

const APP_DIR = /\{app:([A-Za-z0-9][A-Za-z0-9-]*)\}/g;

/**
 * `template` with each `{app:<name>}` replaced by the folder of app `<name>`, or `apps/<name>`
 * when the project has no such app. A module config default such as `{app:client}/public` reads
 * the folder from section `apps` this way.
 */
export function appDir(template: string, apps: ResolvedApp[]): string {
  return template.replace(APP_DIR, (_m, name: string) => apps.find((a) => a.name === name)?.path ?? `apps/${name}`);
}

/**
 * The web apps that node app `nodeApp` serves. With no `nodeApp`, every web app that has a
 * `servedBy`.
 */
export function servedWebApps(apps: readonly ResolvedApp[], nodeApp: string | undefined): ResolvedApp[] {
  return apps.filter((a) => a.runtime === 'web' && a.servedBy !== undefined && (nodeApp === undefined || a.servedBy === nodeApp));
}

/** The file name of the server bundle in the `server` folder of `ssrOutDirs`. */
export const SERVER_ENTRY_FILE = 'entry-server.mjs';

/** The build folders of web app `app`, relative to the project root: the client and server bundles, and those of its Mini App. */
export function ssrOutDirs(app: string): { client: string; server: string; miniClient: string; miniServer: string } {
  return { client: `dist/${app}/client`, server: `dist/${app}/server`, miniClient: `dist/${app}/mini/client`, miniServer: `dist/${app}/mini/server` };
}

/** The path of the first app of `runtime`, or `fallback` when the project has none. */
export function appPath(sections: Record<string, unknown>, runtime: AppRuntime, fallback: string): string {
  return sectionApps(sections).find((a) => a.runtime === runtime)?.path ?? fallback;
}

/**
 * The JSON of `contracts/apps.json`, which Python reads with `launchwright.kernel.load_apps`. A
 * process lists `modules` only when it sets them. A web app holds its resolved `ssr` and `miniApp`. With `sections`, the file holds them as
 * `sections`, the module sections that Python `load_settings` reads when its caller passes none.
 * A section value that comes from an env key is `{ "$env": "<KEY>" }`; write no secret value.
 * With `environments`, the file holds the partial sections of each environment as `environments`,
 * which `load_settings` merges over `sections`.
 */
export function appsContract(
  apps: ResolvedApp[],
  sections?: Record<string, unknown>,
  environments?: Record<string, unknown>,
): { apps: Record<string, unknown>; sections?: Record<string, unknown>; environments?: Record<string, unknown> } {
  const out: Record<string, unknown> = {};
  for (const a of apps) {
    const processes = Object.fromEntries(
      a.processes.map((p) => [p.name, { command: p.command, port: p.port ?? false, lanes: p.lanes ?? [], count: p.count ?? 1, ...(p.modules === undefined ? {} : { modules: p.modules }) }]),
    );
    out[a.name] = {
      runtime: a.runtime,
      path: a.path,
      modules: a.modules,
      processes,
      ...(a.servedBy === undefined ? {} : { servedBy: a.servedBy }),
      ...(a.ssr === undefined ? {} : { ssr: a.ssr }),
      ...(a.miniApp === undefined ? {} : { miniApp: a.miniApp }),
    };
  }
  return { apps: out, ...(sections === undefined ? {} : { sections }), ...(environments === undefined ? {} : { environments }) };
}
