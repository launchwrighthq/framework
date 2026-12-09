import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError, type ResolvedApp, type ResolvedMiniApp, type ResolvedSsr, resolveApps, z } from '@launchwrighthq/kernel';

/** One process of an app, in the shape of `ResolvedApp.processes` of the kernel. */
export interface DeployProcess {
  name: string;
  /** The command. Empty: the default entry of the image. */
  command: string;
  port?: boolean | undefined;
  lanes?: string[] | undefined;
  /** The modules of the process, a subset of the app modules. Absent: every module of the app. */
  modules?: string[] | undefined;
  /** The copies of the process, as `count` of the apps contract. A target renders this many services. Absent reads as 1. */
  count?: number | undefined;
}

/** One app of the `apps` section, in the shape of `ResolvedApp` of the kernel. */
export interface DeployApp {
  name: string;
  runtime: 'node' | 'python' | 'web';
  path: string;
  modules?: string[];
  processes: DeployProcess[];
  servedBy?: string;
  /** A `web` app: the resolved SSR switch. Absent in a contract that an older kernel wrote: SSR off. */
  ssr?: ResolvedSsr;
  /** A `web` app with a Telegram Mini App. */
  miniApp?: ResolvedMiniApp;
}

/** The file that `lw apps contract` writes from the `apps` section, relative to the project root. */
export const APPS_FILE = 'contracts/apps.json';

const ssrJson = z.object({ enabled: z.boolean(), stream: z.boolean().default(true), fallback: z.enum(['shell', 'error']).optional() });

function ssrOf(s: z.infer<typeof ssrJson>): ResolvedSsr {
  return { enabled: s.enabled, stream: s.stream, ...(s.fallback === undefined ? {} : { fallback: s.fallback }) };
}

const appsJson = z.object({
  apps: z.record(
    z.string(),
    z.object({
      runtime: z.enum(['node', 'python', 'web']),
      path: z.string().min(1),
      modules: z.array(z.string()).default([]),
      processes: z.record(z.string(), z.object({ command: z.string().default(''), port: z.boolean().default(false), lanes: z.array(z.string()).default([]), count: z.number().int().min(1).default(1), modules: z.array(z.string()).optional() })).default({}),
      servedBy: z.string().min(1).optional(),
      ssr: ssrJson.optional(),
      miniApp: z.object({ mount: z.string().min(1), ssr: ssrJson }).optional(),
    }),
  ),
});

/** The apps of the text of `contracts/apps.json`. Throws `deploy.apps.invalid` that names the file. */
export function parseApps(text: string, path = APPS_FILE): DeployApp[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new LaunchwrightError('deploy.apps.invalid', `${path} is not valid JSON`, { cause, context: { file: path } });
  }
  const parsed = appsJson.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
    throw new LaunchwrightError('deploy.apps.invalid', `${path} is invalid: ${problems.join('; ')}`, { cause: parsed.error, context: { file: path, problems } });
  }
  return Object.entries(parsed.data.apps).map(([name, a]) => ({
    name,
    runtime: a.runtime,
    path: a.path,
    modules: a.modules,
    processes: Object.entries(a.processes).map(([p, proc]) => ({ name: p, ...proc })),
    ...(a.servedBy === undefined ? {} : { servedBy: a.servedBy }),
    ...(a.ssr === undefined ? {} : { ssr: ssrOf(a.ssr) }),
    ...(a.miniApp === undefined ? {} : { miniApp: { mount: a.miniApp.mount, ssr: ssrOf(a.miniApp.ssr) } }),
  }));
}

/**
 * The apps of config section `apps`: the list that `resolveApps` of the kernel gives, with every
 * default filled in. Undefined when the config has no such list, so the caller reads `contracts/apps.json`.
 */
export function configApps(store: { section<T>(name: string): T }): DeployApp[] | undefined {
  let raw: unknown;
  try {
    raw = store.section<unknown>('apps');
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return undefined;
    throw err;
  }
  return Array.isArray(raw) ? (raw as ResolvedApp[]) : undefined;
}

/** Reads `contracts/apps.json` under the project root. A missing file throws `deploy.apps.missing`. */
export async function readApps(root: string): Promise<DeployApp[]> {
  const path = join(root, APPS_FILE);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LaunchwrightError('deploy.apps.missing', `no ${APPS_FILE}: a target names apps, so run lw apps contract to write it`, { cause, context: { file: path } });
    }
    throw new LaunchwrightError('deploy.apps.read', `cannot read ${path}`, { cause, context: { file: path } });
  }
  return parseApps(text, path);
}

/** The deploy service of one process: the app name for the process named after the app, else `<app>-<process>`. */
export function serviceName(app: string, process: string): string {
  return process === app ? app : `${app}-${process}`;
}

/**
 * The env variable of the setting `http.forward.targets`, as JSON. `lw dev` gives the same name
 * (`FORWARD_TARGETS_ENV` of @launchwrighthq/dev), and `forwardTargets` of @launchwrighthq/http reads it.
 */
const FORWARD_TARGETS_ENV = 'LW_HTTP_FORWARD_TARGETS';

/** The command of the default process of an app as `resolveApps` of the kernel gives it. */
function defaultCommand(app: DeployApp): string | undefined {
  return resolveApps({ apps: { [app.name]: { runtime: app.runtime } } })[0]?.processes[0]?.command;
}

/**
 * The processes of an app. The default process (named after the app, with the default entry of
 * its runtime) gets an empty command, so its service runs the image command: `npm start` of the app
 * folder for a Node app, `python -m <app>` for a Python app. An app with no processes runs that
 * default process.
 */
export function processesOf(app: DeployApp): DeployProcess[] {
  if (app.processes.length === 0) return [{ name: app.name, command: '' }];
  const entry = defaultCommand(app);
  return app.processes.map((p) => (p.name === app.name && p.command === entry ? { ...p, command: '' } : p));
}

/** `processes` of a target: by app, the processes that the target deploys. */
export type ProcessSubset = Record<string, string[]>;

/** The copy limit of a process on a compose node: the `lw dev` `MAX_REPLICAS` value. */
export const MAX_COPIES = 16;

/** `scale` of a target: the copy count per process, keyed by `<app>.<process>`. The deploy twin of `lw dev --scale`. */
export type ScaleMap = Record<string, number>;

/**
 * The processes of `app` that a target deploys: `only` when given, else every process. Throws
 * `deploy.target.config` at `processes.<app>` for a name that the app does not have.
 */
export function deployedProcesses(app: DeployApp, target: string, only?: string[]): DeployProcess[] {
  const all = processesOf(app);
  if (only === undefined) return all;
  const unknown = only.filter((p) => !all.some((q) => q.name === p));
  if (unknown.length > 0) {
    throw new LaunchwrightError('deploy.target.config', `target ${target}: processes.${app.name} names ${unknown.join(', ')}, which app ${app.name} does not have (processes: ${all.map((p) => p.name).join(', ')})`, {
      context: { target, key: `processes.${app.name}` },
    });
  }
  return all.filter((p) => only.includes(p.name));
}

/** Throws `deploy.target.config` at `processes.<app>` for an app that `apps` of the target does not list. */
export function checkProcessApps(target: string, apps: string[] | undefined, subset: ProcessSubset | undefined): void {
  for (const app of Object.keys(subset ?? {})) {
    if (!apps?.includes(app)) {
      throw new LaunchwrightError('deploy.target.config', `target ${target}: processes names app ${app}, which apps does not list (apps: ${apps?.join(', ') ?? 'none'})`, {
        context: { target, key: `processes.${app}` },
      });
    }
  }
}

/** The app of `name` that target `target` deploys. Throws `deploy.apps.unknown`, or `deploy.apps.web` for a web app. */
export function deployableApp(apps: DeployApp[], name: string, target: string): DeployApp {
  const app = apps.find((a) => a.name === name);
  if (!app) {
    throw new LaunchwrightError('deploy.apps.unknown', `target ${target} names app ${name}, which the apps section does not hold (apps: ${apps.map((a) => a.name).join(', ') || 'none'})`, {
      context: { target, app: name },
    });
  }
  if (app.runtime === 'web') {
    throw new LaunchwrightError('deploy.apps.web', `target ${target} names app ${name}, a web app: the node app that serves it carries its files. Name that app instead.`, {
      context: { target, app: name },
    });
  }
  return app;
}

type ServiceEntry = Record<string, unknown>;

/** The service of one process: the settings of `[targets.<t>.services.<service>]` over the process. */
function processService(app: DeployApp, p: DeployProcess, own: ServiceEntry | undefined, target: string, service: string): ServiceEntry {
  if (p.port === true && own?.port === undefined) {
    throw new LaunchwrightError('deploy.target.config', `target ${target}: process ${app.name}.${p.name} listens on a port. Set port in [targets.${target}.services.${service}].`, {
      context: { target, key: `services.${service}.port` },
    });
  }
  const environment = { LW_APP: app.name, LW_PROCESS: p.name, ...((own?.environment as Record<string, string> | undefined) ?? {}) };
  return { ...(p.command ? { command: p.command } : {}), ...own, environment, app: app.name, process: p.name };
}

/**
 * The address of each process service with a port, by `<app>.<process>`: `http://<service>:<port>`
 * on the Compose network.
 */
function composeAddresses(services: Record<string, ServiceEntry>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, svc] of Object.entries(services)) {
    if (typeof svc.app === 'string' && typeof svc.process === 'string' && typeof svc.port === 'number') out[`${svc.app}.${svc.process}`] = `http://${name}:${svc.port}`;
  }
  return out;
}

/** Each process service of a `node` app with `FORWARD_TARGETS_ENV` in its environment, unless the target sets it. */
function withForwardTargets(services: Record<string, ServiceEntry>, nodeApps: ReadonlySet<string>): Record<string, ServiceEntry> {
  const targets = composeAddresses(services);
  if (Object.keys(targets).length === 0) return services;
  const value = JSON.stringify(targets);
  return Object.fromEntries(
    Object.entries(services).map(([name, svc]) => {
      if (typeof svc.process !== 'string' || !nodeApps.has(svc.app as string)) return [name, svc];
      return [name, { ...svc, environment: { [FORWARD_TARGETS_ENV]: value, ...(svc.environment as Record<string, string>) } }];
    }),
  );
}

/**
 * The compose services of the apps that a target deploys: one service per process,
 * on the image of its app, with the env file of that process. `own` is the `services` table of the
 * target. An entry with the name of a process service sets its port, health path, domain and
 * environment. Any other entry stays as it is and runs the release image. Each process service of
 * a `node` app gets the address of every process service with a port in `FORWARD_TARGETS_ENV`.
 * With `subset`, an app of it gets services for its listed processes only, and an entry that names
 * a left-out process service is refused at `services.<service>`.
 *
 * A process with resolved count n > 1 renders n services `<service>-1` .. `<service>-n`, each with
 * `LW_REPLICA=<i>` in its environment, the values that `lw dev` gives. Count 1 renders one service
 * named `<service>` with no `LW_REPLICA`. `scale["<app>.<process>"]` overrides the process count for
 * the target: 0 deploys no copy of that process, and a value over 1 for a port process is refused.
 * A `[services.<service>]` entry applies to every copy; an entry that names a copy is refused.
 */
export function appServices(apps: DeployApp[], names: string[], own: Record<string, ServiceEntry>, target: string, subset?: ProcessSubset, scale: ScaleMap = {}): Record<string, ServiceEntry> {
  const out: Record<string, ServiceEntry> = { ...own };
  const nodeApps = new Set<string>();
  const usedScale = new Set<string>();
  /** The process services rendered as copies (count > 1), by base name, so a copy-named entry is refused. */
  const counted = new Map<string, number>();
  const configError = (message: string, key: string): LaunchwrightError =>
    new LaunchwrightError('deploy.target.config', `target ${target}: ${message}`, { context: { target, key } });
  for (const name of names) {
    const app = deployableApp(apps, name, target);
    if (app.runtime === 'node') nodeApps.add(app.name);
    const deployed = new Set(deployedProcesses(app, target, subset?.[name]).map((p) => p.name));
    for (const p of processesOf(app)) {
      const service = serviceName(app.name, p.name);
      const key = `${app.name}.${p.name}`;
      if (!deployed.has(p.name)) {
        if (service in own) throw configError(`[services.${service}] sets process ${key}, which processes.${app.name} leaves out`, `services.${service}`);
        continue;
      }
      let n = p.count ?? 1;
      if (Object.hasOwn(scale, key)) {
        usedScale.add(key);
        n = scale[key] as number;
      }
      if (n > MAX_COPIES) throw configError(`process ${key} has count ${n}, and a compose node runs ${MAX_COPIES} copies at most`, `scale.${key}`);
      if (p.port === true && n > 1) {
        throw configError(`process ${key} has a port and count ${n}. A compose node runs one copy of a port process; scale it across nodes, or set its count to 1 on ${target}.`, `scale.${key}`);
      }
      if (n === 0) {
        if (service in own) throw configError(`[services.${service}] sets process ${key}, which scale sets to 0 on ${target}`, `services.${service}`);
        continue;
      }
      const base = processService(app, p, own[service], target, service);
      if (n === 1) {
        out[service] = base;
        continue;
      }
      delete out[service];
      counted.set(service, n);
      for (let i = 1; i <= n; i += 1) {
        out[`${service}-${i}`] = { ...base, environment: { ...(base.environment as Record<string, string>), LW_REPLICA: String(i) } };
      }
    }
  }
  for (const entry of Object.keys(own)) {
    const m = /^(.+)-(\d+)$/.exec(entry);
    if (m && counted.has(m[1] as string)) throw configError(`[services.${entry}] names a copy of ${m[1]}. A services entry names the base service ${m[1]} and applies to every copy.`, `services.${entry}`);
  }
  const unused = Object.keys(scale).filter((k) => !usedScale.has(k));
  if (unused.length > 0) throw configError(`scale names ${unused.join(', ')}, which the target does not deploy`, `scale.${unused[0]}`);
  return withForwardTargets(out, nodeApps);
}
