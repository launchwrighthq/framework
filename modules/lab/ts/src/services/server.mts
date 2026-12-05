// The server of `lw lab open` on 127.0.0.1, at a port of the dev port registry. The app's Vite
// server starts with it. The frame server starts on the first frame request, because a project
// without a client config still opens its data, model and review experiments.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { defaultConfigDir, PortRegistry, portsFile } from '@launchwrighthq/dev';
import type { LabConfig } from '../config.mts';
import type { LabContext, LabServices } from '../http/route.mts';
import { labDeviceList } from '../ui/services/devices.mts';
import { listExperiments, readExperiment } from './experiments.mts';
import { listRuns, readRun } from './runs.mts';
import { type LabFrontend, labHandler } from './server-handler.mts';
import { drop, pick } from './status.mts';

export type { LabFrontend, Middleware } from './server-handler.mts';

export interface LabServerOptions {
  /** The folder of the port registry. Default: `~/.config/launchwright`; `lw lab open` passes its own. */
  configDir?: string;
  /** The bind check of the port registry. */
  isFree?: (port: number) => Promise<boolean>;
  /** The parsed config section `qa`: its legs with a viewport join the devices. */
  qa?: unknown;
  /** The project locales, from config section `i18n`. Default `['en']`. */
  locales?: string[];
  services?: LabServices;
  /** The Lab app server and the page SDK. Default: the app's own Vite server. */
  app?: (token: string) => Promise<LabFrontend & { sdk(): Promise<string> }>;
  /** The frame server. Default: the project's client Vite server with the frame plugin. */
  cells?: () => Promise<LabFrontend>;
  /** Where a failed request is reported. Default: standard error. */
  log?: (line: string) => void;
}

export interface LabServer {
  /** `http://127.0.0.1:<port>/lab/`. */
  url: string;
  token: string;
  close(): Promise<void>;
}

/** The package folder `ts/`: a `/@fs/` URL of the app source may hold its path. */
const PACKAGE_DIR = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');

/**
 * The folders whose own path the dot segment guard skips: the project, the package and the
 * workspace root that Vite serves `/@fs/` files from. A checkout may sit under a dot folder.
 */
export async function labRoots(root: string): Promise<string[]> {
  const { searchForWorkspaceRoot } = await import('vite');
  return [...new Set([root, PACKAGE_DIR, searchForWorkspaceRoot(PACKAGE_DIR)])];
}

/** Starts a frontend once, on first use. A failed start is tried again on the next request. */
function lazy(start: () => Promise<LabFrontend>): { get(): Promise<LabFrontend>; close(): Promise<void> } {
  let running: Promise<LabFrontend> | undefined;
  return {
    get() {
      running ??= start().catch((err: unknown) => {
        running = undefined;
        throw err;
      });
      return running;
    },
    close: async () => (running === undefined ? undefined : (await running).close()),
  };
}

async function defaultApp(root: string, token: string): Promise<LabFrontend & { sdk(): Promise<string> }> {
  const { createAppServer, sdkSource } = await import('./app-server.mts');
  const vite = await createAppServer(root, token);
  return { handle: vite.middlewares, sdk: () => sdkSource(vite), close: () => vite.close() };
}

async function defaultCells(root: string, config: LabConfig): Promise<LabFrontend> {
  const { createCellServer } = await import('../ui/services/mount.mts');
  const vite = await createCellServer(root, config);
  return { handle: vite.middlewares, close: () => vite.close() };
}

function moduleServices(root: string, origin: string, devices: LabContext['devices']): LabServices {
  return {
    listExperiments: (r) => listExperiments(r),
    readExperiment: (r, slug) => readExperiment(r, slug),
    pick,
    drop,
    listRuns,
    readRun,
    async takeShots(slug) {
      const { takeShots } = await import('../ui/services/shots.mts');
      await takeShots(root, slug, { url: origin, devices: Object.fromEntries(devices.map((d) => [d.name, d])) });
    },
  };
}

function listen(server: ReturnType<typeof createServer>, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', (cause) => reject(new LaunchwrightError('lab.server.listen', `The Lab server cannot listen on 127.0.0.1:${port}.`, { cause })));
    server.listen(port, '127.0.0.1', resolve);
  });
}

/** Serves the Lab app of `root` on 127.0.0.1 at a registry port: owner `<root>#lab`, preferred `lab.port`. */
export async function startLabServer(root: string, config: LabConfig, opts: LabServerOptions = {}): Promise<LabServer> {
  const token = randomBytes(32).toString('base64url');
  const devices = labDeviceList(config, opts.qa);
  const registry = new PortRegistry(portsFile(opts.configDir ?? defaultConfigDir({}, homedir())), opts.isFree ? { isFree: opts.isFree } : {});
  const owner = `${root}#lab`;
  const port = (await registry.claim([{ owner, port: config.port }]))[owner] as number;
  const origin = `http://127.0.0.1:${port}`;
  const services = opts.services ?? moduleServices(root, origin, devices);
  const ctx: LabContext = { root, config, token, services, devices, locales: opts.locales ?? ['en'] };
  const app = await (opts.app ?? ((t: string) => defaultApp(root, t)))(token);
  const cells = lazy(opts.cells ?? (() => defaultCells(root, config)));
  const log = opts.log ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const server = createServer(labHandler(ctx, { port, roots: await labRoots(root), app, cells: () => cells.get(), log }));
  try {
    await listen(server, port);
  } catch (err) {
    await app.close();
    throw err;
  }
  return {
    url: `${origin}/lab/`,
    token,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all([app.close(), cells.close()]);
      await registry.release();
    },
  };
}
