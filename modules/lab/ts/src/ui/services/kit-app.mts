// The app of a kit outside a dev server: the first Vite config of `lab.client` and `lab.apps`
// whose plugins render that kit. The static Kit build and the story catalogue load the config once
// and keep its plugins, without the plugins that write the app's own documents and bundles.
import { dirname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { ConfigEnv, Plugin, PluginOption, UserConfig } from 'vite';
import type { UiKitName } from '../../services/kit-protocol.mts';
import { kitOf } from './mount.mts';

/**
 * The plugins of an app config that a Kit page leaves out, by name prefix: the generated app
 * entries and document, the document budget, the source map upload, the server import paths, the
 * OCR files that the console build copies and the loading screen of the console document.
 */
export const KIT_SKIPPED_PLUGINS: readonly string[] = [
  'lw-build:client-entries',
  'lw-build:mini-app-target',
  'lw-build:document-budget',
  'lw-build:hidden-sourcemaps',
  'lw:framework-import-paths',
  'lw-partners-spend-import-assets',
  'lw-console:loader',
];

export interface KitAppConfig {
  /** The absolute Vite config file and its folder. */
  configFile: string;
  appDir: string;
  /** The config of the file, with its plugins flat and without `KIT_SKIPPED_PLUGINS`. */
  config: UserConfig;
}

/** The plugins of `option` as a flat list: nested lists and promises resolved, empty entries left out. */
export async function flatPlugins(option: PluginOption | PluginOption[] | undefined): Promise<Plugin[]> {
  const value = await option;
  if (Array.isArray(value)) return (await Promise.all(value.map((v) => flatPlugins(v)))).flat();
  return value === null || value === undefined || value === false ? [] : [value as Plugin];
}

/** The config keys of an app that a Kit build and the catalogue set themselves. */
const OWN_KEYS = ['plugins', 'build', 'environments', 'builder', 'base', 'root', 'cacheDir', 'mode'] as const;

/** The config of `app` without the keys that the caller sets: plugins, build, environments, base, root, cache and mode. */
export function sharedConfig(app: KitAppConfig): UserConfig {
  const rest: UserConfig = { ...app.config };
  for (const key of OWN_KEYS) delete rest[key];
  return rest;
}

export function keptPlugin(plugin: Plugin): boolean {
  return !KIT_SKIPPED_PLUGINS.some((prefix) => plugin.name.startsWith(prefix));
}

type ConfigExport = UserConfig | Promise<UserConfig> | ((env: ConfigEnv) => UserConfig | Promise<UserConfig>);

/**
 * The config of `configFile` through the Vite module runner, which reads the TypeScript sources of
 * workspace packages. Its inline environment logs at `silent`, so the dynamic imports of a server
 * module print no analysis warning.
 */
async function importConfig(configFile: string, env: ConfigEnv): Promise<UserConfig> {
  const { runnerImport } = await import('vite');
  const { module } = await runnerImport<{ default?: ConfigExport }>(configFile, { logLevel: 'silent' });
  const value = module.default;
  const config: unknown = await (typeof value === 'function' ? value(env) : value);
  if (typeof config !== 'object' || config === null) throw new LaunchwrightError('lab.kit.app', `The Vite config ${configFile} gave no config.`, { context: { config: configFile } });
  return config as UserConfig;
}

async function loadApp(configFile: string, env: ConfigEnv): Promise<KitAppConfig & { kit: UiKitName }> {
  const appDir = dirname(configFile);
  const config = await importConfig(configFile, env);
  const plugins = await flatPlugins(config.plugins);
  const kit = kitOf(plugins.map((p) => p.name));
  return { configFile, appDir, kit, config: { ...config, plugins: plugins.filter(keptPlugin) } };
}

/**
 * The first app of `configs` (paths relative to `root`) whose plugins render `kit`. A missing file
 * is left out. Throws `lab.kit.app` when no app renders the kit.
 */
export async function findKitApp(root: string, configs: readonly string[], kit: UiKitName, env: ConfigEnv): Promise<KitAppConfig> {
  const seen: string[] = [];
  for (const path of configs) {
    const configFile = join(root, path);
    if ((await pathKind(configFile)) !== 'file') continue;
    const app = await loadApp(configFile, env);
    seen.push(`${path} (${app.kit})`);
    if (app.kit === kit) return { configFile: app.configFile, appDir: app.appDir, config: app.config };
  }
  const found = seen.length === 0 ? 'none of them exists' : `the apps are ${seen.join(', ')}`;
  throw new LaunchwrightError('lab.kit.app', `No app of lab.client and lab.apps renders the ${kit} kit: ${found}. Add the Vite config of a ${kit} app to lab.apps.`, {
    context: { kit, configs: [...configs] },
  });
}
