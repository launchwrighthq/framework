// The build inputs of an app image at a commit, and the input hash that names its tag.
import { createHash } from 'node:crypto';
import { matchesGlob } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { APPS_FILE, type DeployApp, parseApps } from './apps.mts';
import type { CommitTree } from './commit-tree.mts';
import { dependencyDirs, folderPackages, type WorkspacePackage } from './workspace-graph.mts';

/** The version of the input recipe. A change of the input rules bumps it, so every app builds once. */
export const IMAGE_RECIPE_VERSION = '1';

/** The root files that every app image takes: manifests, lockfiles and the build ignore file. */
export const ROOT_INPUTS: readonly string[] = ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'package-lock.json', 'pyproject.toml', 'uv.lock', '.dockerignore'];

/** The folder of the vendored packages. */
export const VENDOR_DIR = 'vendor';

export const DEFAULT_PLATFORMS: readonly string[] = ['linux/amd64'];

/** The tag prefix of an input hash tag. */
export const INPUT_TAG_PREFIX = 'in-';

export interface AppInputs {
  app: string;
  /** Each input path and its git object id, sorted by path. */
  files: Array<{ path: string; oid: string }>;
  /** The sha256 hex of the recipe version, the platforms and the files. */
  hash: string;
  /** `in-<first 12 hex>`. */
  tag: string;
}

/** Every app of `contracts/apps.json` at the commit. Throws `deploy.apps.missing` when the commit has no such file. */
export async function treeApps(tree: CommitTree): Promise<DeployApp[]> {
  if (!tree.files.has(APPS_FILE)) {
    throw new LaunchwrightError('deploy.apps.missing', `commit ${tree.commit.slice(0, 12)} has no ${APPS_FILE}: run lw apps contract and commit it`, { context: { file: APPS_FILE } });
  }
  return parseApps(await tree.read(APPS_FILE));
}

/** The apps of `contracts/apps.json` at the commit that have an image: node and python apps. */
export async function imageApps(tree: CommitTree): Promise<Map<string, DeployApp>> {
  return new Map((await treeApps(tree)).filter((a) => a.runtime !== 'web').map((a) => [a.name, a]));
}

/** True when `path` is `glob`, sits under the folder `glob`, or matches it as a glob. */
export function pathMatches(path: string, glob: string): boolean {
  const folder = glob.replace(/\/+$/, '');
  return path === folder || path.startsWith(`${folder}/`) || matchesGlob(path, glob);
}

/** The sha256 hex of the input recipe. */
export function inputHash(platforms: readonly string[], files: ReadonlyArray<{ path: string; oid: string }>): string {
  const h = createHash('sha256');
  h.update(`recipe ${IMAGE_RECIPE_VERSION}\nplatforms ${platforms.join(',')}\n`);
  for (const f of files) h.update(`${f.path}\t${f.oid}\n`);
  return h.digest('hex');
}

/** The context folder of a build as a path in the archive, or '' for the repository root. */
function contextFolder(context: string | undefined): string {
  return (context ?? '.').replace(/^\.\/?/, '').replace(/\/+$/, '');
}

/** The archive folders of the named build contexts. A context at the root takes no folder: the globs name what it copies. */
function namedFolders(contexts: Readonly<Record<string, string>> | undefined): string[] {
  return Object.values(contexts ?? {}).map(contextFolder).filter((f) => f !== '');
}

function selectInputs(tree: CommitTree, name: string, platforms: readonly string[], keep: (path: string) => boolean): AppInputs {
  const files = [...tree.files]
    .filter(([path]) => keep(path))
    .map(([path, oid]) => ({ path, oid }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hash = inputHash(platforms, files);
  return { app: name, files, hash, tag: `${INPUT_TAG_PREFIX}${hash.slice(0, 12)}` };
}

function requireDockerfile(tree: CommitTree, name: string, dockerfile: string, kind: string): void {
  if (!tree.files.has(dockerfile)) {
    throw new LaunchwrightError('deploy.images.dockerfile', `${kind} ${name} has no ${dockerfile} at commit ${tree.commit.slice(0, 12)}: run lw ci workflows and commit it`, { context: { app: name, file: dockerfile } });
  }
}

/**
 * The inputs of one app image: its folder, the root manifests and lockfiles, the workspace
 * packages it depends on, `vendor/` and the `extra` globs. `serves` holds the folders of the web
 * apps that the image renders on the server: each one and its workspace packages are inputs too.
 * `dockerfile` is a path in the repository, default `<app path>/Dockerfile`, and an input itself.
 * A `context` other than the root adds its folder, and so does each named build context. Throws `deploy.images.dockerfile` when the
 * Dockerfile is missing.
 */
export async function appInputs(
  tree: CommitTree,
  packages: readonly WorkspacePackage[],
  req: { app: string; path: string; platforms: readonly string[]; extra?: readonly string[]; serves?: readonly string[]; dockerfile?: string; context?: string; contexts?: Readonly<Record<string, string>> },
): Promise<AppInputs> {
  const dockerfile = req.dockerfile ?? `${req.path}/Dockerfile`;
  requireDockerfile(tree, req.app, dockerfile, 'app');
  const own = [req.path, ...(req.serves ?? [])];
  const start = (await Promise.all(own.map((dir) => folderPackages(tree, dir)))).flat();
  const context = contextFolder(req.context);
  const folders = [...own, VENDOR_DIR, ...dependencyDirs(packages, start), ...(context === '' ? [] : [context]), ...namedFolders(req.contexts)];
  const globs = req.extra ?? [];
  return selectInputs(tree, req.app, req.platforms, (path) => ROOT_INPUTS.includes(path) || path === dockerfile || folders.some((d) => path.startsWith(`${d}/`)) || globs.some((g) => pathMatches(path, g)));
}

/**
 * The inputs of an extra image, which `contracts/apps.json` does not hold: the Dockerfile, the root
 * manifests and lockfiles, the `context` folder when it is not the root, each named build context folder, and the `inputs` globs.
 * A root context has no folder to read, so the globs name what the image copies.
 */
export function extraInputs(
  tree: CommitTree,
  req: { name: string; dockerfile: string; context: string; platforms: readonly string[]; inputs?: readonly string[]; contexts?: Readonly<Record<string, string>> },
): AppInputs {
  requireDockerfile(tree, req.name, req.dockerfile, 'extra image');
  const context = contextFolder(req.context);
  const globs = req.inputs ?? [];
  const named = namedFolders(req.contexts);
  return selectInputs(tree, req.name, req.platforms, (path) => ROOT_INPUTS.includes(path) || path === req.dockerfile || (context !== '' && path.startsWith(`${context}/`)) || named.some((d) => path.startsWith(`${d}/`)) || globs.some((g) => pathMatches(path, g)));
}
