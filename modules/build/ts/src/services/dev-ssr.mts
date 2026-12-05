// The dev server of a web app with SSR on. Vite runs in middleware mode inside the serving node
// process: the node app renders each document, and Vite serves the modules and the hot updates.
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { createServer, createServerModuleRunner, type InlineConfig, mergeConfig, type PluginOption, type ViteDevServer } from 'vite';
import { ESModulesEvaluator, type ModuleRunner } from 'vite/module-runner';
import { appConfig } from './app-config.mts';
import { DOCUMENT_TEMPLATE, SERVER_ENTRY_MODULE } from './client-entries.mts';
import { frameworkSpecifiers } from './framework-externals.mts';

export interface DevSsrOptions {
  /** The absolute web app folder: the Vite root. */
  root: string;
  /** The Mini App target, served under `mount`. */
  mini?: { mount: string };
  /**
   * The HTTP server of the node app. Vite attaches its hot update socket to it (`server.hmr.server`),
   * so no second port opens. Without it, hot updates are off and a page edit shows on the next request.
   */
  httpServer?: Server;
  /**
   * Imports a module that the dev server keeps outside, such as a framework package. Default: a
   * dynamic `import()` here. The node app passes its own, so the page and the app share one copy
   * of each package also when a test runner loads the app.
   */
  importExternal?: (url: string) => Promise<unknown>;
  /** Plugins over the app config, such as the Telegram shell of the Mini App. */
  plugins?: PluginOption[];
  /** Merged over the config last. */
  config?: InlineConfig;
}

/** The exports of `virtual:lw-server-entry`. */
export interface ServerEntry {
  library: string;
  pages: unknown;
  createRenderer(opts: unknown): unknown;
}

export type NextFunction = (err?: unknown) => void;

export interface DevSsr {
  /** Serves the modules, the assets and the hot updates of the app. Calls `next` for a document. */
  middleware(req: IncomingMessage, res: ServerResponse, next: NextFunction): void;
  /** Loads the server entry. A changed source file loads again on the next call, with no restart. */
  loadServerEntry(): Promise<ServerEntry>;
  /** The `index.html` of the app, or the framework template, after the Vite HTML transforms for `url`. */
  template(url: string): Promise<string>;
  server: ViteDevServer;
  close(): Promise<void>;
}

/** The evaluator of the server modules: the inlined modules run here, the external ones through `importExternal`. */
class HostEvaluator extends ESModulesEvaluator {
  constructor(private readonly importExternal: (url: string) => Promise<unknown>) {
    super();
  }

  override runExternalModule(url: string): Promise<unknown> {
    return this.importExternal(url);
  }
}

/** The module runner of the `ssr` environment. A changed file runs again on the next import. */
function serverRunner(server: ViteDevServer, importExternal: ((url: string) => Promise<unknown>) | undefined): ModuleRunner {
  const evaluator = importExternal === undefined ? new ESModulesEvaluator() : new HostEvaluator(importExternal);
  return createServerModuleRunner(server.environments.ssr, { hmr: false, evaluator });
}

function isServerEntry(value: unknown): value is ServerEntry {
  const v = value as Partial<ServerEntry> | null;
  return typeof v === 'object' && v !== null && typeof v.library === 'string' && typeof v.createRenderer === 'function';
}

async function readTemplate(root: string): Promise<string> {
  const file = join(root, 'index.html');
  try {
    return await readFile(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return DOCUMENT_TEMPLATE;
    throw new LaunchwrightError('build.dev.template', `${file} cannot be read.`, { cause, context: { file } });
  }
}

/** Starts Vite in middleware mode for the web app in `opts.root`. */
export async function createDevSsr(opts: DevSsrOptions): Promise<DevSsr> {
  const base = await appConfig({ dir: opts.root, ...(opts.mini === undefined ? {} : { mini: opts.mini }), plugins: opts.plugins ?? [] });
  // The framework packages load in the node process, so the renderer shares the tokens of the app.
  // The `runner` loader compiles the Vite config file of the app, and the framework source that it
  // imports, with Vite. The default loader imports that source with Node, which strips only some TS.
  const dev: InlineConfig = {
    configLoader: 'runner',
    appType: 'custom',
    server: { middlewareMode: true, hmr: opts.httpServer === undefined ? false : { server: opts.httpServer } },
    environments: { ssr: { resolve: { external: frameworkSpecifiers(opts.root) } } },
  };
  const server = await createServer(mergeConfig(mergeConfig(base, dev), opts.config ?? {}));
  const runner = serverRunner(server, opts.importExternal);
  return {
    server,
    middleware: (req, res, next) => server.middlewares(req, res, next),
    async loadServerEntry() {
      const entry = (await runner.import(SERVER_ENTRY_MODULE)) as Record<string, unknown>;
      if (!isServerEntry(entry)) {
        throw new LaunchwrightError('build.dev.entry', `The server entry of ${opts.root} exports no library and createRenderer.`, { context: { root: opts.root, exports: Object.keys(entry) } });
      }
      return entry;
    },
    async template(url) {
      return server.transformIndexHtml(url, await readTemplate(opts.root));
    },
    async close() {
      await runner.close();
      await server.close();
    },
  };
}
