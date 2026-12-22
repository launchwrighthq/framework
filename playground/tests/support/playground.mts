// Shared helpers of the playground gate: boot the playground, sign a user in, run `lw`.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, symlink } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USERS, SESSIONS } from '@launchwrighthq/auth';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { HTTP_SIZING, readSizing } from '@launchwrighthq/http';
import { type App, jsonLogger, provider, type Provider } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { createPlaygroundApp, type PlaygroundOptions, playgroundSections, playgroundServer } from '../../apps/api/src/main.mts';
import projectConfig from '../../launchwright.config.ts';
import { touchCliSources } from '../../../tools/repo/cli-sources.mts';

export const PLAYGROUND = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const REPO = resolve(PLAYGROUND, '..');
const LW = join(REPO, 'cli', 'dist', 'main.mjs');

/** The system actor of seeds: it holds every leaf. */
export const SYSTEM = { userId: 'seed', tenantId: DEFAULT_TENANT_ID, via: 'system' as const };

export interface Booted {
  app: App;
  hono: ReturnType<typeof playgroundServer>;
  logs: string[];
}

/** A provider that runs `fn` in `register()` after the modules it names. */
export function bindings(name: string, requires: string[], fn: (app: App) => void): Provider {
  return provider({ name, requires, register: fn });
}

/** Binds the HTTP sizing of a fixed container of 2 CPUs and 4 GiB, so no test reads the cgroup files of the host. */
export const sizingProvider = provider({
  name: 'test-sizing',
  requires: ['http'],
  register: (app) => app.instance(HTTP_SIZING, readSizing({ read: () => undefined, hostCpus: () => 2, hostMemory: () => 4 * 1024 ** 3 })),
});

/**
 * `sections` with config `client.ssr.missingBundle` `skip`, unless they set it: a test that
 * builds no client boots and serves no page, instead of failing with `client.ssr.bundle_missing`.
 */
export function withoutClientBuild(sections: Record<string, unknown>): Record<string, unknown> {
  const client = (sections['client'] ?? {}) as { ssr?: Record<string, unknown> };
  return { ...sections, client: { ...client, ssr: { missingBundle: 'skip', ...client.ssr } } };
}

/** Boots the playground with its log lines kept in memory. Call `app.shutdown()` after. */
export async function bootPlayground(opts: PlaygroundOptions = {}): Promise<Booted> {
  const logs: string[] = [];
  const extra = [...(opts.extra ?? []), sizingProvider];
  const sections = withoutClientBuild(opts.sections ?? playgroundSections(opts));
  const app = await createPlaygroundApp({ ...opts, sections, extra, logger: jsonLogger({ write: (line: string) => void logs.push(line) }) });
  await app.boot();
  return { app, hono: playgroundServer(app), logs };
}

/** Creates a user in `tenantId` with the leaves of a new role, and a session cookie for them. */
export async function signedIn(app: App, leaves: string[], tenantId = DEFAULT_TENANT_ID): Promise<{ userId: string; cookie: string }> {
  const user = await app.get(USERS).create(tenantId, { displayName: 'Operator' });
  const rbac = app.get(RBAC);
  const system = { ...SYSTEM, tenantId };
  const role = await rbac.createRole(system, { slug: `r-${user.id.slice(-8)}`, label: 'Test role', tenantId });
  if (leaves.length > 0) await rbac.grant(system, role.id, leaves);
  await rbac.assign(system, user.id, role.id);
  const { token } = await app.get(SESSIONS).create({ tenantId, userId: user.id, method: 'fake', place: {} });
  return { userId: user.id, cookie: `__Host-lw_session=${token}` };
}

/** `signedIn` with the leaves in a global role, for a page whose data belongs to no tenant. */
export async function signedInGlobally(app: App, leaves: string[]): Promise<{ userId: string; cookie: string }> {
  const operator = await signedIn(app, []);
  const rbac = app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: `g-${operator.userId.slice(-8)}`, label: 'Test global role' });
  await rbac.grant(SYSTEM, role.id, leaves);
  await rbac.assign(SYSTEM, operator.userId, role.id);
  return operator;
}

/** The path of the built `lw`, with its sources in the read trace of the test file. */
export function builtLw(): string {
  touchCliSources(REPO);
  return LW;
}

/** Runs the built `lw` in `cwd`. */
export function lw(args: string[], cwd = PLAYGROUND, env: Record<string, string> = {}): { status: number; stdout: string; stderr: string } {
  // `lw` skips its TypeScript loader under Vitest, so the child gets an environment without the VITEST keys.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST') && k !== 'TEST' && k !== 'NODE_ENV'));
  const run = spawnSync(process.execPath, [builtLw(), ...args], { cwd, encoding: 'utf8', env: { ...clean, ...env }, timeout: 120_000 });
  if (run.error) throw run.error;
  return { status: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

/** A request to the playground server over HTTPS (the `__Host-` cookies need a secure origin). */
export function request(hono: Booted['hono'], path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(hono.request(new Request(`https://playground.test${path}`, { redirect: 'manual', ...init })));
}

type Json = Record<string, unknown>;

/**
 * A copy of `launchwright.config.ts` changed by `edit`. A test swaps a driver or a default here,
 * the way a project edits its config file, and never changes a framework file.
 */
export function configWith(edit: (config: Json & { modules: Record<string, Json>; drivers: Record<string, Record<string, string>> }) => void): Json {
  const modules = { ...projectConfig.modules, auth: { ...projectConfig.modules.auth, routes: { ...projectConfig.modules.auth.routes, replace: {} } }, audience: {} };
  const copy = structuredClone({ ...projectConfig, modules }) as Json & {
    modules: Record<string, Json>;
    drivers: Record<string, Record<string, string>>;
  };
  // structuredClone refuses functions, so the replaced handler and the audience extension go back in by reference.
  (copy.modules['auth'] as { routes: { replace: unknown } }).routes.replace = projectConfig.modules.auth.routes.replace;
  copy.modules['audience'] = { ...projectConfig.modules.audience };
  edit(copy);
  return copy;
}

/** The Playwright browser cache of the account that runs the tests (not HOME, which a runner can move). */
export const BROWSERS_PATH = join(userInfo().homedir, '.cache', 'ms-playwright');

/**
 * The newest `chrome-headless-shell` that `playwright install chromium` put in the cache. A QA
 * test launches it by path, so a build older than the one Playwright pins still runs. Throws with
 * the install command when there is none.
 */
export function headlessShell(): string {
  const dirs = existsSync(BROWSERS_PATH) ? readdirSync(BROWSERS_PATH).filter((d) => d.startsWith('chromium_headless_shell-')) : [];
  const found = dirs
    .map((d) => ({ build: Number(d.split('-')[1]), path: join(BROWSERS_PATH, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell') }))
    .filter((d) => existsSync(d.path))
    .sort((a, b) => b.build - a.build)[0];
  if (!found) throw new Error(`No chrome-headless-shell under ${BROWSERS_PATH}. Run: pnpm exec playwright install chromium`);
  return found.path;
}

type PackageJson = { name?: string; workspaces?: string[]; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

async function readPackage(dir: string): Promise<PackageJson | null> {
  try {
    return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as PackageJson;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`cannot read ${join(dir, 'package.json')}`, { cause });
  }
}

/** The folders of `<root>/<glob>` for workspace globs of the form `dir/*`. */
async function globDirs(root: string, globs: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const glob of globs) {
    const parent = join(root, glob.replace(/\/\*$/, ''));
    const entries = await readdir(parent, { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return [];
      throw cause;
    });
    out.push(...entries.filter((e) => e.isDirectory()).map((e) => join(parent, e.name)));
  }
  return out;
}

/**
 * Installs a project made by `lw new` against this checkout, with no network: a symlink in
 * `<project>/node_modules` for each dependency. A `@launchwrighthq/*` name links to its
 * workspace package (`modules/<m>/ts`, `cli`, `themes/*`), a project workspace package to its
 * folder, and every other name to the copy in the `node_modules` of the playground. Throws for a
 * name that none of them has.
 */
export async function linkWorkspace(project: string): Promise<void> {
  const packages = new Map<string, string>();
  for (const dir of [join(REPO, 'cli'), ...(await globDirs(REPO, ['modules/*'])).map((d) => join(d, 'ts')), ...(await globDirs(REPO, ['themes/*']))]) {
    const name = (await readPackage(dir))?.name;
    if (name) packages.set(name, dir);
  }
  const manifest = await readPackage(project);
  if (manifest === null) throw new Error(`${project} has no package.json`);
  for (const dir of await globDirs(project, manifest.workspaces ?? [])) {
    const own = await readPackage(dir);
    if (own?.name) packages.set(own.name, dir);
  }
  const wanted = new Set([...Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }), ...[...packages.entries()].filter(([, d]) => d.startsWith(project)).map(([n]) => n)]);
  for (const name of wanted) {
    const target = packages.get(name) ?? (await realpath(join(PLAYGROUND, 'node_modules', name)));
    const link = join(project, 'node_modules', name);
    await mkdir(dirname(link), { recursive: true });
    await symlink(target, link);
  }
}
