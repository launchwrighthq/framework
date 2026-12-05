// The Vite config of one web app for `lw build` and `lw dev`: its own `vite.config.*` when it has
// one, else the preset of its UI library. The caller adds its own keys over it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ResolvedSsr } from '@launchwrighthq/kernel';
import { type InlineConfig, mergeConfig, type PluginOption } from 'vite';
import { miniAppTarget } from './client-entries.mts';
import { miniAppPreset, webPreset } from './presets.mts';
import { uiOfApp } from './ui-library.mts';

const CONFIG_FILES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];

/** The fields of a resolved app that a build reads. A `ResolvedApp` of the kernel fits. */
export interface WebAppTarget {
  name: string;
  path: string;
  ssr?: ResolvedSsr;
  miniApp?: { mount: string; ssr: ResolvedSsr };
}

/** The `vite.config.*` of the app folder `dir`, or false when it has none. */
export function appConfigFile(dir: string): string | false {
  return CONFIG_FILES.map((f) => join(dir, f)).find((f) => existsSync(f)) ?? false;
}

export interface AppConfigOptions {
  /** The absolute app folder: the Vite root. */
  dir: string;
  /** The Mini App mount, for the Mini App target. */
  mini?: { mount: string };
  /** Render on the server. Default true. */
  ssr?: boolean;
  /** Plugins over the app config, such as the Telegram shell of the Mini App. */
  plugins?: PluginOption[];
}

/**
 * The inline config of an app. With its own config file, the inline part sets the root and, for
 * the Mini App, the base and the `miniAppTarget` marker; the file keeps its plugins. Without one,
 * the inline part is the preset.
 */
export async function appConfig(opts: AppConfigOptions): Promise<InlineConfig> {
  const configFile = appConfigFile(opts.dir);
  const mount = opts.mini?.mount;
  const own: InlineConfig = { root: opts.dir, configFile, plugins: opts.plugins ?? [] };
  if (configFile !== false) {
    return mergeConfig(own, mount === undefined ? {} : { base: mount, plugins: [miniAppTarget(mount)] });
  }
  const ui = await uiOfApp(opts.dir);
  const ssr = opts.ssr === false ? { ssr: false as const } : {};
  const preset = mount === undefined ? webPreset({ ui, ...ssr }) : miniAppPreset({ ui, mount, ...ssr });
  return mergeConfig(preset, own);
}
