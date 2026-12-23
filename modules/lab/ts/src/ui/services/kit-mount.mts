// The Kit frames of one app server: the page `<base>~kit` and its virtual entry. The entry imports
// the framework stories of the app's kit, the project stories in `lab/kit/<kit>/`, the theme CSS and
// the frame runtime `kit-cell.mts`, and mounts with Solid or React. `kit-build.mts` builds the same
// page and entry into static files.
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind, pathKindSync } from '@launchwrighthq/kernel/fs';
import type { Plugin } from 'vite';
import { KIT_INDEX, KIT_PAGE, type UiKitName } from '../../services/kit-protocol.mts';
import { walkFiles } from '../../services/walk.mts';

export const KIT_ENTRY = 'virtual:lab-kit';
/** The entry in the page of a static build: a URL, so the HTML build resolves it. */
export const KIT_ENTRY_URL = '/@lw/lab-kit-entry';
const PACKAGE_JSON = fileURLToPath(new URL('../../../package.json', import.meta.url));

const MOUNTS: Record<UiKitName, string> = {
  solid: `import { createComponent, ErrorBoundary } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { render } from 'solid-js/web';
const mount = (component, props, target, fail) => {
  const [state, setState] = createStore({ ...props });
  const dispose = render(() => createComponent(ErrorBoundary, { fallback: (err) => { fail(err); return null; }, get children() { return createComponent(component, state); } }), target);
  return { update: (next) => setState(reconcile({ ...next })), unmount: dispose };
};`,
  react: `import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
const mount = (component, props, target, fail) => {
  const root = createRoot(target, { onUncaughtError: fail });
  flushSync(() => root.render(createElement(component, props)));
  return { update: (next) => flushSync(() => root.render(createElement(component, next))), unmount: () => root.unmount() };
};`,
};

/** `serve`: a dev server page with `/@fs/` imports. `build`: a static build with file imports. */
export type KitTarget = 'serve' | 'build';

export interface KitEntryOptions {
  kit: UiKitName;
  /** Default `serve`. */
  target?: KitTarget;
  /** Absolute paths: the client package root, the framework stories, the theme CSS, the project CSS and stories. */
  client: string;
  frameworkStories: readonly string[];
  css: readonly string[];
  projectStories: readonly string[];
}

function serveUrl(path: string): string {
  const slashed = path.replace(/\\/g, '/');
  return `/@fs${slashed.startsWith('/') ? '' : '/'}${slashed}`;
}

/** The source of the virtual entry of a Kit frame. */
export function kitEntry(opts: KitEntryOptions): string {
  const fsUrl = opts.target === 'build' ? (path: string) => path.replace(/\\/g, '/') : serveUrl;
  const runtime = fsUrl(fileURLToPath(new URL('./kit-cell.mts', import.meta.url)));
  const framework = opts.frameworkStories.map((file, i) => `import { stories as framework${i} } from ${JSON.stringify(fsUrl(file))};`);
  const project = opts.projectStories.map((file, i) => `import * as story${i} from ${JSON.stringify(fsUrl(file))};`);
  const list = [...opts.frameworkStories.map((_, i) => `...framework${i}`), ...opts.projectStories.map((_, i) => `...storiesOf(story${i})`)];
  return `${opts.css.map((file) => `import ${JSON.stringify(fsUrl(file))};`).join('\n')}
import * as client from ${JSON.stringify(fsUrl(opts.client))};
import { startKitCell } from ${JSON.stringify(runtime)};
${framework.join('\n')}
${project.join('\n')}
${MOUNTS[opts.kit]}
const storiesOf = (mod) => (Array.isArray(mod.stories) ? mod.stories : mod.default === undefined ? [] : [mod.default]);
void startKitCell({ client, kit: ${JSON.stringify(opts.kit)}, stories: [${list.join(', ')}], mount, search: location.search });
`;
}

/**
 * Vite optimizes a dependency that it finds late and answers 504 to the old URL. The frame has no
 * hot update socket to hear the reload, so a failed entry reloads the page, three times at most.
 */
const RELOAD_ON_ERROR = "var n=Number(sessionStorage.getItem('lw-kit-reloads')||0);if(n<3){sessionStorage.setItem('lw-kit-reloads',String(n+1));setTimeout(function(){location.reload()},300)}";

/** The page rules of a Kit frame: a centered stage for one story, a grid of tiles for a gallery. */
const FRAME_CSS = `body { margin: 0; background: var(--lw-color-surface); color: var(--lw-color-on-surface); font: 14px/1.5 var(--lw-font-sans); }
html[data-kit-mode="single"] body { min-height: 100vh; box-sizing: border-box; padding: 40px; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at 1px 1px, color-mix(in srgb, var(--lw-color-outline-variant) 80%, transparent) 1px, transparent 0) 0 0 / 18px 18px, var(--lw-color-surface); }
html[data-kit-mode="single"] #lab-cell { width: 100%; max-width: 720px; display: flex; justify-content: center; }
html[data-kit-mode="single"] #lab-cell > * { max-width: 100%; }
html[data-kit-layout="fill"] #lab-cell > *, .lw-kit-tile__stage[data-layout="fill"] > * { width: 100%; }
html[data-kit-mode="gallery"], html[data-kit-mode="gallery"] body { background: transparent; }
html[data-kit-mode="gallery"] body { padding: 4px; }
.lw-kit-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
.lw-kit-tile { position: relative; margin: 0; display: flex; flex-direction: column; border: 1px solid var(--lw-color-outline-variant); border-radius: 14px; background: var(--lw-color-surface); overflow: hidden; transition: border-color .15s, box-shadow .15s; }
.lw-kit-tile__stage { flex: 1; min-height: 150px; display: flex; align-items: center; justify-content: center; padding: 24px; overflow: hidden; }
.lw-kit-tile__stage > * { max-width: 100%; }
.lw-kit-tile__caption { padding: 10px 14px; border-top: 1px solid var(--lw-color-outline-variant); font-size: 13px; font-weight: 600; background: var(--lw-color-surface-container-low); }
.lw-kit-tile__hit { position: absolute; inset: 0; z-index: 2; border: 0; border-radius: 14px; background: transparent; cursor: pointer; }
.lw-kit-tile:has(.lw-kit-tile__hit:hover) { border-color: var(--lw-color-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--lw-color-primary) 18%, transparent); }
.lw-kit-tile__hit:focus-visible { outline: 2px solid var(--lw-color-primary); outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) { .lw-kit-tile { transition: none; } }`;

/** The page of a Kit frame. A static build loads the entry by its URL and never reloads on an error. */
export function kitHtml(kit: UiKitName, target: KitTarget = 'serve'): string {
  const script =
    target === 'build' ? `<script type="module" src="${KIT_ENTRY_URL}"></script>` : `<script type="module" src="/@id/__x00__${KIT_ENTRY}" onerror="${RELOAD_ON_ERROR}"></script>`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kit (${kit})</title>
<style>${FRAME_CSS}</style></head>
<body>
<div id="lab-cell"></div>
${script}
</body>
</html>
`;
}

/** True for a path of the Kit page under `base`: `<base>~kit`, `<base>~kit/` and `<base>~kit/index.html`. */
export function isKitPage(pathname: string, base: string): boolean {
  return pathname === `${base}${KIT_PAGE}` || pathname === `${base}${KIT_PAGE}/` || pathname === `${base}${KIT_INDEX}`;
}

/** The story files of the project for `kit`: `lab/kit/<kit>/**\/*.story.tsx`, sorted. */
export async function projectStoryFiles(root: string, kit: UiKitName): Promise<string[]> {
  const dir = join(root, 'lab', 'kit', kit);
  if ((await pathKind(dir)) !== 'dir') return [];
  return (await walkFiles(dir)).filter((file) => file.endsWith('.story.tsx')).map((file) => join(dir, file));
}

/** The file of `specifier` resolved from the first of `dirs` that has it, or undefined. */
function findFirst(specifier: string, dirs: readonly string[]): string | undefined {
  for (const dir of dirs) {
    try {
      return createRequire(join(dir, 'package.json')).resolve(specifier);
    } catch (err) {
      if ((err as { code?: string }).code !== 'MODULE_NOT_FOUND' && (err as { code?: string }).code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw err;
    }
  }
  return undefined;
}

/** `findFirst` that throws `lab.kit.resolve` when no package of `dirs` has the file. */
export function resolveFirst(specifier: string, dirs: readonly string[]): string {
  const file = findFirst(specifier, dirs);
  if (file !== undefined) return file;
  throw new LaunchwrightError('lab.kit.resolve', `The Kit frames need ${specifier}, and no package of ${dirs.join(', ')} resolves it.`, { context: { specifier } });
}

/**
 * True when a `node_modules` of `dir` or of a parent folder holds package `name`. `require.resolve`
 * also reads `NODE_PATH`, where the pnpm command shims put every package of the workspace.
 */
function installs(dir: string, name: string): boolean {
  if (pathKindSync(join(dir, 'node_modules', name)) === 'dir') return true;
  const parent = dirname(dir);
  return parent !== dir && installs(parent, name);
}

/**
 * The framework story lists of `kit`: the kit of `ui`, then the console parts when a package of
 * `dirs` has the console. The console has React parts only.
 */
export function frameworkStoryFiles(kit: UiKitName, lab: string, dirs: readonly string[]): string[] {
  const own = resolveFirst(`@launchwrighthq/ui/${kit}/stories`, [lab]);
  const consoleParts = kit === 'react' ? findFirst('@launchwrighthq/console/react/stories', dirs.filter((dir) => installs(dir, '@launchwrighthq/console'))) : undefined;
  return consoleParts === undefined ? [own] : [own, consoleParts];
}

export interface KitPluginOptions {
  root: string;
  /** The folder of the app's Vite config. */
  appDir: string;
  /** The theme name of config section `ui`. */
  theme: string;
  /** Project CSS files, relative to the project. */
  css: readonly string[];
  /** Gets the kit of the app once Vite resolved its config. */
  onKit?: (kit: UiKitName) => void;
}

/** The source of the Kit entry of the app of `opts`, with the paths that the app resolves. */
export async function kitEntrySource(opts: Omit<KitPluginOptions, 'onKit'>, kit: UiKitName, target: KitTarget = 'serve'): Promise<string> {
  const lab = dirname(PACKAGE_JSON);
  const dirs = [opts.appDir, opts.root, lab];
  return kitEntry({
    kit,
    target,
    client: resolveFirst('@launchwrighthq/client', dirs),
    frameworkStories: frameworkStoryFiles(kit, lab, [opts.appDir, opts.root]),
    css: [resolveFirst(`@launchwrighthq/theme-${opts.theme}/theme.css`, dirs), ...opts.css.map((file) => join(opts.root, file))],
    projectStories: await projectStoryFiles(opts.root, kit),
  });
}

/** The Vite plugin that serves `<base>~kit` (also as `<base>~kit/index.html`) and its entry. */
export function labKitPlugin(opts: KitPluginOptions, kitOf: (pluginNames: readonly string[]) => UiKitName): Plugin {
  let kit: UiKitName = 'react';
  let base = '/';
  return {
    name: 'launchwright:lab-kit',
    apply: 'serve',
    configResolved(resolved) {
      kit = kitOf(resolved.plugins.map((p) => p.name));
      base = resolved.base;
      opts.onKit?.(kit);
    },
    resolveId: (id) => (id === KIT_ENTRY ? `\0${KIT_ENTRY}` : undefined),
    load: (id) => (id === `\0${KIT_ENTRY}` ? kitEntrySource(opts, kit) : undefined),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://lab.invalid');
        if (req.method !== 'GET' || !isKitPage(url.pathname, base)) return next();
        server
          .transformIndexHtml(req.url ?? '/', kitHtml(kit), req.originalUrl)
          .then((html) => {
            res.statusCode = 200;
            res.setHeader('content-type', 'text/html; charset=utf-8');
            res.setHeader('cache-control', 'no-store');
            res.end(html);
          })
          .catch((err: unknown) => next(new LaunchwrightError('lab.kit.page', `The Kit page of ${relative(opts.root, opts.appDir)} could not be built.`, { cause: err })));
      });
    },
  };
}
