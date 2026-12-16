// The static Kit frame build of one kit: `vite build` of the Kit page over the config of the app
// that renders the kit. It writes `<out>/~kit/index.html` and its assets, with every URL under
// `base`, so a static host serves the frames that the Lab serves from its dev server.
import { isAbsolute, join, relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { InlineConfig, Plugin } from 'vite';
import { KIT_INDEX, type UiKitName } from '../../services/kit-protocol.mts';
import { findKitApp, type KitAppConfig, sharedConfig } from './kit-app.mts';
import { KIT_ENTRY, KIT_ENTRY_URL, kitEntrySource, kitHtml } from './kit-mount.mts';

export interface KitBuildOptions {
  /** The project root. */
  root: string;
  kit: UiKitName;
  /** The Vite configs of `lab.client` and `lab.apps`, relative to the root. */
  apps: readonly string[];
  /** The theme name of config section `ui`. */
  theme: string;
  /** Project CSS files of `lab.kit.css`, relative to the root. */
  css: readonly string[];
  /** The URL path that serves the output folder, with a slash at each end, such as `/framework/kit/react/`. */
  base: string;
  /** The absolute output folder. The build empties it first. */
  out: string;
}

export interface KitBuildResult {
  /** The absolute Kit page `<out>/~kit/index.html`. */
  page: string;
  /** The Vite config of the app that renders the kit, relative to the root. */
  app: string;
}

/** The plugin of a Kit build: the page at `page` and its entry, both with no file on disk. */
export function labKitBuildPlugin(opts: Pick<KitBuildOptions, 'root' | 'kit' | 'theme' | 'css'> & { appDir: string }, page: string): Plugin {
  const entry = `\0${KIT_ENTRY}`;
  return {
    name: 'launchwright:lab-kit-build',
    apply: 'build',
    enforce: 'pre',
    resolveId: (id) => (id === page ? page : id === KIT_ENTRY_URL || id === KIT_ENTRY ? entry : undefined),
    load(id) {
      if (id === page) return kitHtml(opts.kit, 'build');
      if (id === entry) return kitEntrySource({ root: opts.root, appDir: opts.appDir, theme: opts.theme, css: opts.css }, opts.kit, 'build');
      return undefined;
    },
  };
}

/** The inline Vite config of a Kit build over the loaded config of `app`. */
export function kitBuildConfig(app: KitAppConfig, opts: KitBuildOptions): InlineConfig {
  const rest = sharedConfig(app);
  const page = join(app.appDir, KIT_INDEX);
  return {
    ...rest,
    configFile: false,
    root: app.appDir,
    base: opts.base,
    mode: 'production',
    logLevel: 'warn',
    cacheDir: join(opts.root, 'node_modules', '.vite', `lab-kit-${opts.kit}`),
    // The root of `@launchwrighthq/client` reads the Node `global` at load, as in the dev frames.
    define: { ...rest.define, global: 'globalThis' },
    plugins: [labKitBuildPlugin({ ...opts, appDir: app.appDir }, page), ...(app.config.plugins ?? [])],
    build: { outDir: opts.out, emptyOutDir: true, rolldownOptions: { input: page } },
  };
}

/** True when `out` is the project root or a folder above it, which the build would empty. */
function holdsRoot(out: string, root: string): boolean {
  const back = relative(resolve(out), resolve(root));
  return back === '' || (!back.startsWith('..') && !isAbsolute(back));
}

/** Builds the Kit frames of `opts.kit`. Throws `lab.kit.out`, `lab.kit.app` or `lab.kit.build`. */
export async function buildKit(opts: KitBuildOptions): Promise<KitBuildResult> {
  if (holdsRoot(opts.out, opts.root)) {
    throw new LaunchwrightError('lab.kit.out', `The Kit build empties its output folder, and ${opts.out} holds the project. Pick a folder such as dist/kit/${opts.kit}.`, {
      context: { out: opts.out },
    });
  }
  const app = await findKitApp(opts.root, opts.apps, opts.kit, { command: 'build', mode: 'production', isSsrBuild: false, isPreview: false });
  const { build } = await import('vite');
  try {
    await build(kitBuildConfig(app, opts));
  } catch (cause) {
    throw new LaunchwrightError('lab.kit.build', `The ${opts.kit} Kit build over ${relative(opts.root, app.configFile)} failed.`, { cause, context: { kit: opts.kit } });
  }
  const page = join(opts.out, KIT_INDEX);
  if ((await pathKind(page)) !== 'file') throw new LaunchwrightError('lab.kit.build', `The ${opts.kit} Kit build wrote no ${KIT_INDEX} in ${opts.out}.`, { context: { kit: opts.kit } });
  return { page, app: relative(opts.root, app.configFile) };
}
