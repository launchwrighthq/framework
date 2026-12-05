// The live mount of a `ui` experiment: a second Vite server in middleware mode, built from the
// project's client config (`lab.client`), so a variant gets the product's own plugins, tokens and
// UI kit. Its plugin serves `/lab/cell/<slug>/<variant>`: a page whose virtual entry imports the
// variant, `fixtures.mts` and the frame runtime `cell.mts`, and renders with Solid or React.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { createServer, type InlineConfig, type Plugin, searchForWorkspaceRoot, type ViteDevServer } from 'vite';
import type { LabConfig } from '../../config.mts';
import { SLUG_RE } from '../../services/names.mts';

/** The Vite `base` of the live frames. */
export const CELL_BASE = '/lab/cell/';
const ENTRY_PREFIX = 'virtual:lab-cell/';
const VARIANT_EXTS = ['.tsx', '.jsx', '.ts', '.mts'];

export type UiKit = 'solid' | 'react';

export interface CellEntryOptions {
  /** Absolute path of the variant file. */
  variantFile: string;
  /** Absolute path of `fixtures.mts`, when the experiment has one. */
  fixturesFile?: string | undefined;
  kit: UiKit;
}

/** The `/@fs/` URL of an absolute path. */
function fsUrl(path: string): string {
  const slashed = path.replace(/\\/g, '/');
  return `/@fs${slashed.startsWith('/') ? '' : '/'}${slashed}`;
}

const MOUNTS: Record<UiKit, string> = {
  solid: `import { createComponent, ErrorBoundary } from 'solid-js';
import { render } from 'solid-js/web';
const mount = (component, props, target, fail) => {
  render(() => createComponent(ErrorBoundary, { fallback: (err) => { fail(err); return null; }, get children() { return createComponent(component, props); } }), target);
};`,
  react: `import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
const mount = (component, props, target, fail) => {
  const root = createRoot(target, { onUncaughtError: fail });
  flushSync(() => root.render(createElement(component, props)));
};`,
};

/** The source of the virtual entry of one frame. Bare imports resolve from the project's client. */
export function cellEntry(opts: CellEntryOptions): string {
  const runtime = fsUrl(fileURLToPath(new URL('./cell.mts', import.meta.url)));
  const fixtures = opts.fixturesFile === undefined ? 'const fixtures = {};' : `import * as fixtures from ${JSON.stringify(fsUrl(opts.fixturesFile))};`;
  return `import * as client from '@launchwrighthq/client';
import { startCell } from ${JSON.stringify(runtime)};
import * as variant from ${JSON.stringify(fsUrl(opts.variantFile))};
${fixtures}
${MOUNTS[opts.kit]}
void startCell({ client, variant, fixtures, mount, search: location.search });
`;
}

/** The page of one frame. The Vite HTML transform puts the base before the entry URL. */
export function cellHtml(slug: string, variant: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${slug} / ${variant}</title></head>
<body>
<div id="lab-cell"></div>
<script type="module" src="/@id/__x00__${ENTRY_PREFIX}${slug}/${variant}"></script>
</body>
</html>
`;
}

/** The variant file of `lab/<slug>/variants/<variant>`, or undefined when none exists. */
export async function variantFile(root: string, slug: string, variant: string): Promise<string | undefined> {
  for (const ext of VARIANT_EXTS) {
    const path = join(root, 'lab', slug, 'variants', `${variant}${ext}`);
    if ((await pathKind(path)) === 'file') return path;
  }
  return undefined;
}

/** The UI kit of a resolved project config: Solid when `vite-plugin-solid` is in it, else React. */
export function kitOf(pluginNames: readonly string[]): UiKit {
  return pluginNames.some((name) => name === 'solid' || name.startsWith('solid:')) ? 'solid' : 'react';
}

async function cellModule(root: string, id: string, kit: UiKit): Promise<string> {
  const [slug = '', variant = ''] = id.slice(ENTRY_PREFIX.length + 1).split('/');
  const file = await variantFile(root, slug, variant);
  if (file === undefined) throw new LaunchwrightError('lab.ui.variant', `lab/${slug} has no variant file variants/${variant}.tsx.`, { context: { slug, variant } });
  const fixtures = join(root, 'lab', slug, 'fixtures.mts');
  return cellEntry({ variantFile: file, fixturesFile: (await pathKind(fixtures)) === 'file' ? fixtures : undefined, kit });
}

/** The Vite plugin that serves the frame pages under `CELL_BASE` and their virtual entries. */
export function labCellPlugin(root: string): Plugin {
  let kit: UiKit = 'react';
  return {
    name: 'launchwright:lab-cell',
    apply: 'serve',
    configResolved(resolved) {
      kit = kitOf(resolved.plugins.map((p) => p.name));
    },
    resolveId: (id) => (id.startsWith(ENTRY_PREFIX) ? `\0${id}` : undefined),
    load: (id) => (id.startsWith(`\0${ENTRY_PREFIX}`) ? cellModule(root, id, kit) : undefined),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://lab.invalid');
        const [slug = '', variant = '', ...more] = url.pathname.startsWith(CELL_BASE) ? url.pathname.slice(CELL_BASE.length).split('/') : [];
        if (req.method !== 'GET' || more.length > 0 || !SLUG_RE.test(slug) || !SLUG_RE.test(variant)) return next();
        variantFile(root, slug, variant)
          .then(async (file) => {
            if (file === undefined) {
              res.statusCode = 404;
              res.end(`lab/${slug} has no variant ${variant}`);
              return;
            }
            const html = await server.transformIndexHtml(req.url ?? '/', cellHtml(slug, variant), req.originalUrl);
            res.statusCode = 200;
            res.setHeader('content-type', 'text/html; charset=utf-8');
            res.setHeader('cache-control', 'no-store');
            res.end(html);
          })
          .catch((err: unknown) => next(new LaunchwrightError('lab.ui.page', `The frame page of lab/${slug} ${variant} could not be built.`, { cause: err })));
      });
    },
  };
}

/** The inline Vite config of the frame server over the client config file `configFile`. */
export function cellServerConfig(root: string, configFile: string): InlineConfig {
  const clientRoot = dirname(configFile);
  return {
    configFile,
    configLoader: 'runner',
    root: clientRoot,
    base: CELL_BASE,
    appType: 'custom',
    clearScreen: false,
    cacheDir: join(root, 'node_modules', '.vite', 'lab-cell'),
    server: { middlewareMode: true, ws: false, fs: { allow: [searchForWorkspaceRoot(clientRoot), root] } },
    // The root of `@launchwrighthq/client` reaches `@hono/node-server` through `http`, which reads
    // the Node `global` at load. The client has no browser-only entry, so the frames map it here.
    define: { global: 'globalThis' },
    plugins: [labCellPlugin(root)],
  };
}

/** Starts the frame server over the project's client config. Throws `lab.ui.client` when the file is missing. */
export async function createCellServer(root: string, config: Pick<LabConfig, 'client'>): Promise<ViteDevServer> {
  const configFile = join(root, config.client);
  if ((await pathKind(configFile)) !== 'file') {
    throw new LaunchwrightError('lab.ui.client', `The live frames need the client Vite config, and lab.client names ${config.client}, which does not exist. Set lab.client.`, {
      context: { client: config.client },
    });
  }
  return createServer(cellServerConfig(root, configFile));
}
