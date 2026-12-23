// One `lw build client` of the playground into a temp project root, so test files that run at the
// same time never share a `dist/` folder. The root links the playground files that a boot reads
// (brand, locales, the config), and `node_modules` to the client app's, so the server bundle
// resolves the packages that stay outside it.
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BuildReport, buildWebApp, type DocumentBudgetOptions, partytownTargets } from '@launchwrighthq/build';
import { type ResolvedApp, sectionApps } from '@launchwrighthq/kernel';
import { type PlaygroundOptions, playgroundSections } from '../../apps/api/src/main.mts';
import { type Booted, bootPlayground, PLAYGROUND } from './playground.mts';

export const CLIENT_DIR = join(PLAYGROUND, 'apps/client');

export interface ClientBuild {
  /** The project root of the build: `dist/client/` sits below it. */
  root: string;
  report: BuildReport;
  /** Removes the temp folder of the root. */
  remove(): Promise<void>;
}

/** The resolved `client` app of `launchwright.config.ts`, with its folder as an absolute path. */
export function clientApp(): ResolvedApp {
  const app = sectionApps(playgroundSections()).find((a) => a.name === 'client');
  if (app === undefined) throw new Error('launchwright.config.ts has no app client');
  return { ...app, path: CLIENT_DIR };
}

/** The playground entries that a temp project root never links: its own output and caches. */
const OWN_ENTRIES = new Set(['node_modules', 'dist', '.lw', '.git']);
const BUILD_OUTPUT = /\/(node_modules|dist|\.venv|__pycache__)(\/|$)/;

/**
 * Copies the source of each app, and links the `node_modules` of each. The QA world walks real
 * folders only, so a link to `apps/` hides its world files.
 */
async function copyApps(to: string): Promise<void> {
  const from = join(PLAYGROUND, 'apps');
  await cp(from, to, { recursive: true, filter: (src) => !BUILD_OUTPUT.test(src.slice(from.length)) });
  for (const app of await readdir(from)) {
    if (existsSync(join(from, app, 'node_modules'))) await symlink(join(from, app, 'node_modules'), join(to, app, 'node_modules'), 'dir');
  }
}

/**
 * Makes `root` a project root that reads like the playground: a copy of `apps/` and a link to
 * each other top-level entry of the playground, except its output, its caches and the names in
 * `except`.
 */
export async function linkPlayground(root: string, except: readonly string[] = []): Promise<void> {
  await mkdir(root, { recursive: true });
  for (const name of await readdir(PLAYGROUND)) {
    if (OWN_ENTRIES.has(name) || except.includes(name)) continue;
    if (name === 'apps') await copyApps(join(root, name));
    else await symlink(join(PLAYGROUND, name), join(root, name));
  }
}

/**
 * Builds the client and Mini App bundles with the production mode of a deploy. Vitest sets
 * NODE_ENV to `test`, and Vite takes the mode of the bundles from it, so the build sets it back.
 * The Partytown targets come from `analytics.ga4` of the config, as `lw build` reads them.
 */
export async function buildClient(opts: { budget?: DocumentBudgetOptions } = {}): Promise<ClientBuild> {
  // `pnpm lw-qa` builds outside Vitest, where `tmpDir()` cannot load.
  const dir = await mkdtemp(join(tmpdir(), 'lw-client-build-'));
  const root = join(dir, 'project');
  await linkPlayground(root);
  await symlink(join(CLIENT_DIR, 'node_modules'), join(root, 'node_modules'), 'dir');
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const report = await buildWebApp({ root, app: clientApp(), partytown: partytownTargets(playgroundSections()), ...(opts.budget === undefined ? {} : { budget: opts.budget }), config: { logLevel: 'silent', configLoader: 'runner' } });
    return { root, report, remove: () => rm(dir, { recursive: true, force: true }) };
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
}

/**
 * Boots the playground on the build in `root`, through the client boot binding: the client
 * provider finds the project root from the working folder, as a deployed app does, so the boot
 * runs in `root`. A missing bundle fails the boot.
 */
export async function bootOnBuild(root: string, opts: PlaygroundOptions = {}): Promise<Booted> {
  const base = opts.sections ?? playgroundSections(opts);
  const client = (base['client'] ?? {}) as { ssr?: Record<string, unknown> };
  const sections = { ...base, client: { ...client, ssr: { ...client.ssr, missingBundle: 'fail' } } };
  const cwd = process.cwd();
  process.chdir(root);
  try {
    return await bootPlayground({ ...opts, sections });
  } finally {
    process.chdir(cwd);
  }
}
