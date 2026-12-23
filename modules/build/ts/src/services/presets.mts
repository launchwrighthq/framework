/**
 * Vite presets per app type. Each preset is a function that returns a `UserConfig`,
 * and `overrides` merges over it with `mergeConfig`, so a project changes one key, not the preset.
 */
import { DEFAULT_MINI_APP_MOUNT, SERVER_ENTRY_FILE } from '@launchwrighthq/kernel';
import react from '@vitejs/plugin-react';
import { mergeConfig, type Plugin, type PluginOption, type Rolldown, type UserConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { browserFloor, BROWSER_FLOOR } from './browser-floor.mts';
import { buildStamp } from './build-stamp.mts';
import { clientEntries, type ClientEntriesOptions, miniAppTarget, SERVER_ENTRY_MODULE } from './client-entries.mts';
import { documentBudget, type DocumentBudgetOptions } from './document-budget.mts';
import { frameworkExternal, frameworkImportPaths } from './framework-externals.mts';
import { hiddenSourcemaps, type HiddenSourcemapsOptions } from './hidden-sourcemaps.mts';
import { minifyHtml, type MinifyHtmlOptions } from './minify-html.mts';
import { partytownLib } from './partytown.mts';
import type { UiLibrary } from './ui-library.mts';

export type { UiLibrary } from './ui-library.mts';

/**
 * The default cut of the client graph into files.
 *
 * `$initial` is the rolldown tag of a module that an entry reaches by a static import. The group
 * puts the whole first-document graph in one `core` chunk and leaves each lazy route where it is.
 * Automatic splitting can cut the same graph into many small chunks, and the document then
 * preloads each one, which is one round trip per chunk.
 */
export const DEFAULT_CHUNK_GROUPS: Rolldown.CodeSplittingGroup[] = [{ name: 'core', tags: ['$initial'], priority: 2 }];

/** The server target. Node 22 is the framework floor (master plan). */
export const SERVER_TARGET = 'node22';

export interface ClientPresetOptions {
  /** The output folder. Default `dist`. An SSR web build writes `<outDir>/client` and `<outDir>/server`. */
  outDir?: string;
  /** Document budget options, or false to turn the check off. Default: the budget defaults. */
  budget?: DocumentBudgetOptions | false;
  /** HTML squeeze options, or false to turn it off. */
  minifyHtml?: MinifyHtmlOptions | false;
  /** The browser floor, or false to keep the Vite default target. Default `BROWSER_FLOOR`. */
  browserFloor?: readonly string[] | false;
  /** Hidden source maps and their upload hook. Default: no source maps. */
  sourcemaps?: HiddenSourcemapsOptions;
  /** `codeSplitting.groups` of the client build, or false for automatic splitting. Default `DEFAULT_CHUNK_GROUPS`. */
  chunkGroups?: Rolldown.CodeSplittingGroup[] | false;
  /**
   * Copy the Partytown library to `<client out>/~partytown/` (`partytownLib`). Set it when a GA4
   * surface of this build uses `loader: worker` and the build does not read the project config,
   * such as a direct `vite build`. Default false.
   */
  partytown?: boolean;
  /** The build variables of the bundle stamp (`LW_VERSION`, `LW_RELEASE`, ...). Default: the process environment. */
  vars?: Record<string, string | undefined>;
  /** Merged over the preset with `mergeConfig`. Arrays such as `plugins` add to the preset. */
  overrides?: UserConfig;
}

/** The options of the generated entries that an app may change. */
export type EntriesOptions = Omit<ClientEntriesOptions, 'ui' | 'mini'>;

export interface WebPresetOptions extends ClientPresetOptions {
  /** The UI library. Default `solid`. */
  ui?: UiLibrary;
  /**
   * Default: `vite build` builds the client and the server from the generated entries. `false`
   * builds a client-only SPA from `index.html`. `{ entry }` builds the server from an own entry
   * module, and `index.html` names the client entry.
   */
  ssr?: { entry: string } | false;
  /** The page folder, the root module and own entry files of the generated entries. */
  entries?: EntriesOptions;
}

export interface MiniAppPresetOptions extends ClientPresetOptions {
  /** The UI library. Default `solid`. */
  ui?: UiLibrary;
  /** The path prefix of the Mini App documents and assets: the Vite `base`. Default `/tg/`. */
  mount?: string;
  /** Default: the server-rendered Mini App from the generated entries. `false` builds a SPA shell with base `./`. */
  ssr?: false;
  /** The page folder, the root module and own entry files of the generated entries. */
  entries?: EntriesOptions;
}

export type ConsolePresetOptions = ClientPresetOptions;

export interface SsrPresetOptions {
  /** The server entry module, for example `src/entry-server.tsx`. */
  entry: string;
  /** The UI library to compile JSX for the server, or omit it for a server with no JSX. */
  ui?: UiLibrary;
  /** The output folder. Default `dist/server`. */
  outDir?: string;
  /** The server target. Default `SERVER_TARGET`. */
  target?: string;
  /** Merged over the preset with `mergeConfig`. */
  overrides?: UserConfig;
}

/**
 * The Solid packages that ship JSX source under the `solid` condition. Outside the Vite transform the
 * server loads their DOM build, which throws "Client-only API called on the server side".
 */
const SOLID_SERVER_PACKAGES: readonly string[] = ['lucide-solid'];

/** Compiles `SOLID_SERVER_PACKAGES` for the server, in a dev server and in a server build. */
function solidServerPackages(): Plugin {
  return { name: 'lw-solid-server-packages', config: () => ({ ssr: { noExternal: [...SOLID_SERVER_PACKAGES] } }) };
}

function uiPlugin(ui: UiLibrary, ssr: boolean): PluginOption {
  // `ssr: true` makes Solid emit hydratable client code and SSR server code from the same source.
  return ui === 'solid' ? [solid({ ssr }), solidServerPackages()] : react();
}

/** The plugins of a client build: stamp, floor, HTML squeeze, budget, source maps and the Partytown copy. */
function clientPlugins(opts: ClientPresetOptions): PluginOption[] {
  const vars = opts.vars === undefined ? {} : { vars: opts.vars };
  const plugins: PluginOption[] = [buildStamp(vars)];
  if (opts.browserFloor !== false) plugins.push(browserFloor(opts.browserFloor ?? BROWSER_FLOOR));
  if (opts.minifyHtml !== false) plugins.push(minifyHtml(opts.minifyHtml ?? {}));
  if (opts.budget !== false) plugins.push(documentBudget(opts.budget ?? {}));
  if (opts.sourcemaps) plugins.push(hiddenSourcemaps({ ...vars, ...opts.sourcemaps }));
  if (opts.partytown === true) plugins.push(partytownLib());
  return plugins;
}

function chunking(opts: ClientPresetOptions): UserConfig['build'] {
  const groups = opts.chunkGroups === undefined ? DEFAULT_CHUNK_GROUPS : opts.chunkGroups;
  return groups === false ? {} : { rolldownOptions: { output: { codeSplitting: { groups } } } };
}

function spa(ui: UiLibrary, base: string, opts: ClientPresetOptions): UserConfig {
  const config: UserConfig = {
    base,
    appType: 'spa',
    plugins: [uiPlugin(ui, false), ...clientPlugins(opts)],
    build: { outDir: opts.outDir ?? 'dist', emptyOutDir: true, ...chunking(opts) },
  };
  return mergeConfig(config, opts.overrides ?? {});
}

/** The server bundle file name with no extension: the input name of the `ssr` environment. */
const SERVER_ENTRY_NAME = SERVER_ENTRY_FILE.replace(/\.mjs$/, '');

/**
 * Client and server in one `vite build --app`: the client to `<outDir>/client` with
 * `.vite/manifest.json` and `.vite/ssr-manifest.json`, the server entry to
 * `<outDir>/server/entry-server.mjs`. Every server file is `.mjs`, so Node loads it as a module
 * from any folder. The framework packages stay outside (`frameworkExternal`), with paths relative
 * to the server folder (`frameworkImportPaths`).
 */
function ssrBuild(ui: UiLibrary, base: string, serverEntry: string, plugins: PluginOption[], opts: ClientPresetOptions): UserConfig {
  const outDir = opts.outDir ?? 'dist';
  const config: UserConfig = {
    base,
    appType: 'custom',
    plugins: [uiPlugin(ui, true), ...plugins, ...clientPlugins(opts), frameworkImportPaths()],
    builder: {},
    environments: {
      client: {
        build: { outDir: `${outDir}/client`, emptyOutDir: true, ssrManifest: true, manifest: true, ...chunking(opts) },
      },
      ssr: {
        build: {
          outDir: `${outDir}/server`,
          emptyOutDir: true,
          target: SERVER_TARGET,
          copyPublicDir: false,
          rolldownOptions: {
            input: { [SERVER_ENTRY_NAME]: serverEntry },
            external: frameworkExternal,
            makeAbsoluteExternalsRelative: false,
            output: { entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
          },
        },
      },
    },
  };
  return mergeConfig(config, opts.overrides ?? {});
}

/**
 * The web client: Solid (default) or React, rendered on the server by default. The generated
 * entries (`clientEntries`) give the client entry, the server entry and the page map. `ssr:
 * false` gives a client-only build to `<outDir>`, and `ssr: { entry }` an own server entry.
 */
export function webPreset(opts: WebPresetOptions = {}): UserConfig {
  const ui = opts.ui ?? 'solid';
  if (opts.ssr === false) return spa(ui, '/', opts);
  if (opts.ssr !== undefined) return ssrBuild(ui, '/', opts.ssr.entry, [], opts);
  return ssrBuild(ui, '/', SERVER_ENTRY_MODULE, [clientEntries({ ui, ...opts.entries })], opts);
}

/**
 * The Telegram Mini App, rendered on the server under its mount. The server knows no reader:
 * Telegram puts `initData` in the URL hash. `ssr: false` gives a SPA shell with base `./`.
 */
export function miniAppPreset(opts: MiniAppPresetOptions = {}): UserConfig {
  const ui = opts.ui ?? 'solid';
  if (opts.ssr === false) return spa(ui, './', opts);
  const mount = opts.mount ?? DEFAULT_MINI_APP_MOUNT;
  return ssrBuild(ui, mount, SERVER_ENTRY_MODULE, [miniAppTarget(mount), clientEntries({ ui, mini: true, ...opts.entries })], opts);
}

// An installed framework package ships `.tsx` source, and some files are package entries too. Vite
// leaves an imported `.tsx` out of its dev bundle, and the dev server stops on such an entry.
const BUNDLE_TSX_DEPS: UserConfig = { optimizeDeps: { extensions: ['.tsx'] } };

/** The admin console: a React SPA with no SSR. */
export function consolePreset(opts: ConsolePresetOptions = {}): UserConfig {
  return mergeConfig(BUNDLE_TSX_DEPS, spa('react', '/', opts));
}

/** A server bundle only, for a server entry that a separate client build serves. */
export function ssrPreset(opts: SsrPresetOptions): UserConfig {
  const config: UserConfig = {
    appType: 'custom',
    plugins: opts.ui ? [uiPlugin(opts.ui, true)] : [],
    build: {
      ssr: opts.entry,
      outDir: opts.outDir ?? 'dist/server',
      emptyOutDir: true,
      target: opts.target ?? SERVER_TARGET,
      copyPublicDir: false,
    },
  };
  return mergeConfig(config, opts.overrides ?? {});
}
