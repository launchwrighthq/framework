// `lw build` of one web app: the client and server bundles with the Vite builder, the same for its
// Mini App, then the document budget of each page.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, rendersDocuments, type ResolvedSsr, ssrOutDirs } from '@launchwrighthq/kernel';
import { build, createBuilder, type InlineConfig, mergeConfig, type Plugin, type PluginOption, resolveConfig, type ResolvedConfig } from 'vite';
import { appConfig, type WebAppTarget } from './app-config.mts';
import { CLIENT_ENTRIES_PLUGIN, type ClientEntriesApi } from './client-entries.mts';
import type { DocumentBudgetOptions } from './document-budget.mts';
import { budgetPages, type PageBudget } from './page-budget.mts';
import { partytownLib } from './partytown.mts';

export type BuildTarget = 'web' | 'mini';

/** One build of an app: its output folders and the budget of each page. */
export interface BuildOutput {
  target: BuildTarget;
  /** The absolute client folder. */
  client: string;
  /** The absolute server folder, or null for a client-only build. */
  server: string | null;
  pages: PageBudget[];
}

export interface BuildReport {
  app: string;
  outputs: BuildOutput[];
  /** Each page whose document breaks the budget, in every output. */
  overBudget: Array<PageBudget & { target: BuildTarget }>;
}

export interface BuildWebAppOptions {
  /** The project root. The bundles go to `<root>/dist/<app>/`. */
  root: string;
  app: WebAppTarget;
  /** The Vite mode. Default: the Vite default of a build, `production`. */
  mode?: string;
  /** The page budget. Default `DEFAULT_BUDGET`. */
  budget?: DocumentBudgetOptions;
  /** Merged over the config of each build last. */
  config?: InlineConfig;
  /** The targets that get the Partytown library in `~partytown/` of their client folder (`partytownTargets`). Default: none. */
  partytown?: readonly BuildTarget[];
  /** The Telegram shell plugin of the Mini App. Default: `miniAppShell()` of `@launchwrighthq/client`, resolved from the app folder. */
  miniShell?: () => Promise<PluginOption>;
}

/** `miniAppShell()` of the `@launchwrighthq/client` that the app folder resolves. */
async function clientMiniShell(dir: string): Promise<PluginOption> {
  let file: string;
  try {
    file = createRequire(join(dir, 'package.json')).resolve('@launchwrighthq/client');
  } catch (cause) {
    throw new LaunchwrightError('build.mini.shell', `The Mini App of ${dir} needs miniAppShell of @launchwrighthq/client, and the app does not resolve that package. Add it to the app dependencies.`, {
      cause,
      context: { dir },
    });
  }
  const client = (await import(pathToFileURL(file).href)) as { miniAppShell?: () => PluginOption };
  if (typeof client.miniAppShell !== 'function') throw new LaunchwrightError('build.mini.shell', `${file} exports no miniAppShell.`, { context: { file } });
  return client.miniAppShell();
}

function entriesApi(plugins: readonly Plugin[]): ClientEntriesApi | null {
  const found = plugins.find((p) => p.name === CLIENT_ENTRIES_PLUGIN);
  return (found?.api as ClientEntriesApi | undefined) ?? null;
}

interface TargetBuild {
  target: BuildTarget;
  dir: string;
  /** The server renders the documents (`rendersDocuments`): both bundles, else the client only. */
  ssr: boolean;
  /** SSR is off at the app level, and the generated entries give the fallback documents. */
  fallbackOnly: boolean;
  client: string;
  server: string;
  mini?: { mount: string };
  plugins: PluginOption[];
}

/** The out folders of a target: both environments with SSR, else the client folder at the top level and in the client environment. */
function outConfig(t: TargetBuild): InlineConfig {
  const client = { build: { outDir: t.client, emptyOutDir: true } };
  return t.ssr ? { environments: { client, ssr: { build: { outDir: t.server, emptyOutDir: true } } } } : { ...client, environments: { client } };
}

function targetConfig(base: InlineConfig, t: TargetBuild, opts: BuildWebAppOptions): InlineConfig {
  return mergeConfig(mergeConfig(base, { ...outConfig(t), ...(opts.mode === undefined ? {} : { mode: opts.mode }) }), opts.config ?? {});
}

/** The config as `vite build` resolves it. The `serve` defaults would set NODE_ENV to development for the build that follows. */
function resolveBuild(inline: InlineConfig): Promise<ResolvedConfig> {
  return resolveConfig(inline, 'build', 'production', 'production');
}

/** Throws `build.app.out_dir` when the config of a client-only build moves the client folder away from `t.client`. */
async function checkClientOutDir(t: TargetBuild, inline: InlineConfig): Promise<void> {
  const config = await resolveBuild(inline);
  const outDir = resolve(config.root, config.environments.client?.build.outDir ?? config.build.outDir);
  if (outDir === t.client) return;
  throw new LaunchwrightError('build.app.out_dir', `The Vite config of ${t.dir} writes the ${t.target} client build to ${outDir}, and lw build writes it to ${t.client}. Remove the outDir setting from the config.`, {
    context: { dir: t.dir, target: t.target, outDir, expected: t.client },
  });
}

async function runTarget(t: TargetBuild, opts: BuildWebAppOptions): Promise<BuildOutput> {
  const base = await appConfig({ dir: t.dir, ssr: t.ssr, plugins: t.plugins, ...(t.mini === undefined ? {} : { mini: t.mini }) });
  if (!t.ssr) {
    const inline = targetConfig(base, t, opts);
    await checkClientOutDir(t, inline);
    await build(inline);
    return { target: t.target, client: t.client, server: null, pages: [] };
  }
  const builder = await createBuilder(targetConfig(base, t, opts));
  const client = builder.environments.client;
  if (client === undefined) throw new LaunchwrightError('build.app.client', `The build of ${t.dir} has no client environment.`, { context: { dir: t.dir } });
  const api = entriesApi(client.config.plugins);
  if (t.fallbackOnly && api === null) {
    throw new LaunchwrightError('build.app.entries', `The web app ${t.dir} has SSR off and no own module script in index.html, and its Vite config does not use the generated entries. Add the client script to index.html, or call webPreset with no ssr key.`, {
      context: { dir: t.dir, target: t.target },
    });
  }
  await builder.buildApp();
  const pageFiles = api === null ? {} : await api.pageFiles();
  const pages = await budgetPages({ dir: t.client, base: client.config.base, pageFiles, budget: opts.budget ?? {} });
  return { target: t.target, client: t.client, server: t.server, pages };
}

/**
 * Builds the web app `opts.app` into `<root>/dist/<app>/client` and `/server`, and its Mini App
 * into `dist/<app>/mini/client` and `/server` with the mount as base. Then it measures the
 * document of each page. A page over budget is in the report; it does not throw. A target whose
 * documents the server does not render (`rendersDocuments`) builds `client` only.
 */
export async function buildWebApp(opts: BuildWebAppOptions): Promise<BuildReport> {
  const dir = resolve(opts.root, opts.app.path);
  const dirs = ssrOutDirs(opts.app.name);
  const abs = (p: string): string => resolve(opts.root, p);
  const target = (ssr: ResolvedSsr | undefined): Pick<TargetBuild, 'ssr' | 'fallbackOnly'> => {
    const rendered = rendersDocuments(opts.root, opts.app, ssr);
    return { ssr: rendered, fallbackOnly: rendered && ssr?.enabled === false };
  };
  const partytown = (t: BuildTarget): PluginOption[] => (opts.partytown?.includes(t) === true ? [partytownLib()] : []);
  const targets: TargetBuild[] = [{ target: 'web', dir, ...target(opts.app.ssr), client: abs(dirs.client), server: abs(dirs.server), plugins: partytown('web') }];
  const mini = opts.app.miniApp;
  if (mini !== undefined) {
    const shell = await (opts.miniShell ?? (() => clientMiniShell(dir)))();
    targets.push({ target: 'mini', dir, ...target(mini.ssr), client: abs(dirs.miniClient), server: abs(dirs.miniServer), mini: { mount: mini.mount }, plugins: [shell, ...partytown('mini')] });
  }
  const outputs: BuildOutput[] = [];
  for (const t of targets) outputs.push(await runTarget(t, opts));
  const overBudget = outputs.flatMap((o) => o.pages.filter((p) => p.breaches.length > 0).map((p) => ({ ...p, target: o.target })));
  return { app: opts.app.name, outputs, overBudget };
}
