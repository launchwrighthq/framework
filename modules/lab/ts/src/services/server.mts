// The server of `lw lab open` on 127.0.0.1, at a port of the dev port registry. The app's Vite
// server starts with it. The frame server starts on the first frame request, because a project
// without a client config still opens its data, model and review experiments.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { defaultConfigDir, PortRegistry, portsFile } from '@launchwrighthq/dev';
import type { LabConfig } from '../config.mts';
import type { LabContext, LabServices } from '../http/route.mts';
import { labDeviceList } from '../ui/services/devices.mts';
import { listExperiments, readExperiment } from './experiments.mts';
import type { KitApp, UiKitName } from './kit-protocol.mts';
import { listRuns, readRun } from './runs.mts';
import { type LabFrontend, labHandler } from './server-handler.mts';
import { drop, pick } from './status.mts';

export type { LabFrontend, Middleware } from './server-handler.mts';

/** A frame server and the kit of its app. */
export interface FrameFrontend extends LabFrontend {
  kit: UiKitName;
}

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
  /** The frame server of app `index` (0 is `lab.client`, then `lab.apps`) and its kit. Default: the app's Vite server with the frame plugins. */
  frames?: (index: number) => Promise<FrameFrontend>;
  /** The theme name of config section `ui`, for the Kit frames. Default `default`. */
  theme?: string;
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
function lazy<F extends LabFrontend>(start: () => Promise<F>): { get(): Promise<F>; close(): Promise<void> } {
  let running: Promise<F> | undefined;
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

/** The Vite configs of the frame servers: `lab.client` first, then each other app of `lab.apps`. */
export function appConfigs(config: Pick<LabConfig, 'client' | 'apps'>): string[] {
  return [config.client, ...config.apps.filter((app) => app !== config.client)];
}

async function defaultFrames(root: string, config: LabConfig, theme: string, index: number): Promise<FrameFrontend> {
  const { createFrameServer } = await import('../ui/services/mount.mts');
  const configPath = appConfigs(config)[index];
  if (configPath === undefined) throw new LaunchwrightError('lab.ui.app', `The Lab has no app ${index}; lab.client and lab.apps name ${appConfigs(config).length}.`, { context: { index } });
  let kit: UiKitName = 'react';
  const onKit = (k: UiKitName): void => {
    kit = k;
  };
  const vite = await createFrameServer(root, configPath, index, { theme, css: config.kit.css, onKit });
  return { handle: vite.middlewares, close: () => vite.close(), kit };
}

/** The apps whose Vite config exists, with the kit of each. Starts their frame servers. */
async function listKitApps(root: string, config: LabConfig, frames: (index: number) => Promise<FrameFrontend>): Promise<KitApp[]> {
  const { appBase } = await import('../ui/services/mount.mts');
  const out: KitApp[] = [];
  for (const [index, path] of appConfigs(config).entries()) {
    if ((await pathKind(join(root, path))) !== 'file') continue;
    out.push({ kit: (await frames(index)).kit, base: appBase(index), config: path });
  }
  return out;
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
  const startFrames = opts.frames ?? ((index: number) => defaultFrames(root, config, opts.theme ?? 'default', index));
  const frames = appConfigs(config).map((_, index) => lazy(() => startFrames(index)));
  const frameOf = async (index: number): Promise<FrameFrontend> => {
    const frame = frames[index];
    if (frame === undefined) throw new LaunchwrightError('lab.ui.app', `The Lab has no app ${index}.`, { context: { index, status: 404 } });
    return frame.get();
  };
  const kitApps = (): Promise<KitApp[]> => listKitApps(root, config, frameOf);
  const ctx: LabContext = { root, config, token, services, devices, locales: opts.locales ?? ['en'], kitApps };
  const app = await (opts.app ?? ((t: string) => defaultApp(root, t)))(token);
  const log = opts.log ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const server = createServer(labHandler(ctx, { port, roots: await labRoots(root), app, frames: frameOf, log }));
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
      await Promise.all([app.close(), ...frames.map((f) => f.close())]);
      await registry.release();
    },
  };
}
