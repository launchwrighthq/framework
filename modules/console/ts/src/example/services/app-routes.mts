// The routes of a console app in Node. Vite loads the module script of the app's `index.html`, with
// `react-dom/client` replaced by a stub that keeps the element that the app renders. The `pages`,
// `kind` and `tenant` props of that element give the sidebar, as a browser would show it to an
// operator with every leaf. `document` and `window` are inert while the app loads.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Clock, systemClock } from '@launchwrighthq/kernel/clock';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import type { InlineConfig, Plugin, ViteDevServer } from 'vite';
import type { ExampleApp } from '../../react/services/example-routes.mts';

/** The browser-safe files that give the routes, loaded through the same Vite server as the app. */
const SERVICES = fileURLToPath(new URL('../../react/services/', import.meta.url));

/** The global that the `react-dom/client` stub calls with each rendered element. */
const CAPTURE = '__lwConsoleExampleRender';
const ROOT_STUB_ID = 'virtual:lw-console-example-root';
const ROOT_STUB = `\0${ROOT_STUB_ID}`;
const ROOT_STUB_CODE = [
  `const take = (element) => globalThis.${CAPTURE}?.(element);`,
  'export function createRoot() { return { render: take, unmount() {} }; }',
  'export function hydrateRoot(container, element) { take(element); return { render: take, unmount() {} }; }',
  'export default { createRoot, hydrateRoot };',
].join('\n');

/** The longest wait for the first render after the entry loaded, in milliseconds. */
const RENDER_WAIT_MS = 30_000;

/**
 * Replaces `react-dom/client` with the stub that keeps the rendered element. An alias, because the
 * server hands a dependency to Node before any plugin resolves it, and an alias comes first.
 */
export function captureRootPlugin(): Plugin {
  return {
    name: 'lw-console:example-capture',
    enforce: 'pre',
    config: () => ({ resolve: { alias: [{ find: /^react-dom\/client$/, replacement: ROOT_STUB_ID }] } }),
    resolveId: (source) => (source === ROOT_STUB_ID ? ROOT_STUB : null),
    load: (id) => (id === ROOT_STUB ? ROOT_STUB_CODE : null),
  };
}

/** The URL of the first module script of `html`, from the Vite root, or null when it has none. */
export function entryScript(html: string): string | null {
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype=["']module["']/i.test(tag)) continue;
    const src = /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1];
    if (src !== undefined) return src.startsWith('./') ? src.slice(1) : src.startsWith('/') ? src : `/${src}`;
  }
  return null;
}

/** The props of the first element in `element` and its children that has a `pages` list. */
export function appPropsOf(element: unknown): ExampleApp | null {
  const queue: unknown[] = [element];
  while (queue.length > 0) {
    const next = queue.shift();
    if (Array.isArray(next)) queue.push(...(next as unknown[]));
    if (typeof next !== 'object' || next === null || !('props' in next)) continue;
    const props = (next as { props: unknown }).props as Record<string, unknown> | null;
    if (props !== null && Array.isArray(props.pages)) return props as unknown as ExampleApp;
    if (props?.children !== undefined) queue.push(props.children);
  }
  return null;
}

/** An object that answers every read, call and write with itself, for the browser globals. */
function inert(): unknown {
  const proxy: object = new Proxy(function inertTarget(): undefined {
    return undefined;
  }, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : proxy),
    apply: () => proxy,
    construct: () => proxy,
    set: () => true,
  });
  return proxy;
}

/** Sets `document`, `window` and the render hook on `globalThis`. Gives the call that removes them. */
function installGlobals(onRender: (element: unknown) => void): () => void {
  const scope = globalThis as Record<string, unknown>;
  const added = ['document', 'window'].filter((name) => scope[name] === undefined);
  for (const name of added) scope[name] = inert();
  scope[CAPTURE] = onRender;
  return () => {
    for (const name of [...added, CAPTURE]) delete scope[name];
  };
}

/** The element that the app entry renders first. Throws `console.example.app` when it renders none in time. */
async function renderedElement(server: ViteDevServer, appDir: string, clock: Clock): Promise<unknown> {
  const html = await readFile(join(appDir, 'index.html'), 'utf8');
  const entry = entryScript(html);
  if (entry === null) throw new LaunchwrightError('console.example.app', `${join(appDir, 'index.html')} has no module script.`, { context: { appDir } });
  let take: (element: unknown) => void = () => undefined;
  const rendered = new Promise<unknown>((resolve) => (take = resolve));
  const remove = installGlobals((element) => take(element));
  const done = new AbortController();
  try {
    await server.ssrLoadModule(entry);
    const late = clock.sleep(RENDER_WAIT_MS, done.signal).then(() => {
      throw new LaunchwrightError('console.example.app', `${entry} of ${appDir} rendered nothing with createRoot.`, { context: { appDir } });
    });
    return await Promise.race([rendered, late]);
  } finally {
    done.abort();
    remove();
  }
}

export interface AppRoutesOptions {
  /** The app folder: the Vite root, with `index.html` and the Vite config. */
  appDir: string;
  /** Config over the app config, such as `configFile: false` and the plugins of a test. */
  config?: InlineConfig;
  /** The clock of the wait for the first render. Default: the system clock. */
  clock?: Clock;
}

/**
 * The sidebar routes of the console app in `appDir`, then its UI elements pages. Throws
 * `console.example.routes` when the app does not load in Node, and `console.example.app` when it
 * renders no element with `pages`.
 */
export async function appRoutes(opts: AppRoutesOptions): Promise<string[]> {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: opts.appDir,
    configLoader: 'runner',
    appType: 'custom',
    logLevel: 'error',
    clearScreen: false,
    cacheDir: join(opts.appDir, 'node_modules', '.vite', 'console-example'),
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    ssr: { noExternal: [/^@launchwrighthq\//] },
    ...opts.config,
    plugins: [captureRootPlugin(), ...(opts.config?.plugins ?? [])],
  });
  try {
    const app = appPropsOf(await renderedElement(server, opts.appDir, opts.clock ?? systemClock));
    if (app === null) throw new LaunchwrightError('console.example.app', `The app in ${opts.appDir} renders no element with a pages prop, such as ConsoleApp.`, { context: { appDir: opts.appDir } });
    const { exampleRoutes } = (await server.ssrLoadModule(join(SERVICES, 'example-routes.mts'))) as typeof import('../../react/services/example-routes.mts');
    const { stories } = (await server.ssrLoadModule(join(SERVICES, 'demo-stories.mts'))) as { stories: Array<{ group: string }> };
    return exampleRoutes(app, stories);
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('console.example.routes', `The console app in ${opts.appDir} did not load in Node: ${messageOf(cause)}`, { cause, context: { appDir: opts.appDir } });
  } finally {
    await server.close();
  }
}
