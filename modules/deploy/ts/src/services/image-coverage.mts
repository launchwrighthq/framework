// The image coverage check: each project folder is an input of some image, or is ignored by name.
import { posix } from 'node:path';
import { isManifestFile } from '@launchwrighthq/kernel';
import type { GitRunner } from './commit-rule.mts';
import { type CommitTree, commitTree } from './commit-tree.mts';
import { dockerfileInputs, type DockerfileLocation } from './dockerfile-inputs.mts';
import { appInputs, DEFAULT_PLATFORMS, extraInputs, imageApps, pathMatches, treeApps } from './image-inputs.mts';
import { servedFolders } from './ssr-bundle.mts';
import { workspacePackages } from './workspace-graph.mts';

/** The folders whose first-level subfolders the check covers. */
export const COVERAGE_ROOTS: readonly string[] = ['apps', 'packages', 'modules'];

/** A TypeScript config. An image can copy the one of each package, also of a package that it does not hold. */
const TS_CONFIG = /^tsconfig.*\.json$/;

export interface CoverageFinding {
  folder: string;
  message: string;
}

export interface CoverageInput {
  git: GitRunner;
  commit: string;
  /** The apps with an image. Default: every node and python app of `contracts/apps.json`. */
  apps?: readonly string[];
  /** `inputs` of the `images` step: extra globs per app. */
  inputs?: Readonly<Record<string, readonly string[]>>;
  /** `build` of the `images` step: the Dockerfile and the context of an app. Default: `<app path>/Dockerfile` with the repository as context. */
  build?: Readonly<Record<string, { dockerfile?: string | undefined; context?: string | undefined; contexts?: Readonly<Record<string, string>> | undefined }>>;
  /** `extra` of the `images` step: the extra images by name. */
  extra?: Readonly<Record<string, { dockerfile: string; context?: string | undefined; inputs?: readonly string[] | undefined; contexts?: Readonly<Record<string, string>> | undefined }>>;
  /** `ignore` of the `images` step: folders that no image needs. */
  ignore?: readonly string[];
}

/** The paths that a Dockerfile copies, with no manifest and no TypeScript config: such a file does not show that the image holds its folder. */
async function heldPaths(tree: CommitTree, where: DockerfileLocation): Promise<string[]> {
  return (await dockerfileInputs(tree, where)).inputs.filter((path) => !isManifestFile(path) && !TS_CONFIG.test(posix.basename(path)));
}

/** The input paths of every app image and extra image. */
async function imageInputs(tree: CommitTree, o: CoverageInput): Promise<string[]> {
  const all = await treeApps(tree);
  const apps = await imageApps(tree);
  const packages = await workspacePackages(tree);
  const inputs = new Set<string>();
  for (const name of o.apps ?? [...apps.keys()]) {
    const app = apps.get(name);
    if (app === undefined) continue;
    const { dockerfile = `${app.path}/Dockerfile`, context = '.', contexts = {} } = o.build?.[name] ?? {};
    const extra = [...(o.inputs?.[name] ?? []), ...(await heldPaths(tree, { dockerfile, context, appPath: app.path }))];
    const found = await appInputs(tree, packages, { app: name, path: app.path, platforms: DEFAULT_PLATFORMS, extra, serves: await servedFolders(tree, all, app, dockerfile), dockerfile, context, contexts });
    for (const f of found.files) inputs.add(f.path);
  }
  for (const [name, image] of Object.entries(o.extra ?? {})) {
    const { dockerfile, context = '.', contexts = {} } = image;
    const globs = [...(image.inputs ?? []), ...(await heldPaths(tree, { dockerfile, context, appPath: context }))];
    const found = extraInputs(tree, { name, dockerfile, context, platforms: DEFAULT_PLATFORMS, inputs: globs, contexts });
    for (const f of found.files) inputs.add(f.path);
  }
  return [...inputs];
}

/**
 * One finding for each folder `apps/<x>`, `packages/<x>` or `modules/<x>` of the commit that holds
 * no input of any image and matches no ignore glob. A manifest file or a
 * `tsconfig*.json` that a Dockerfile copies does not count alone. A project test fails on any finding.
 */
export async function checkImageCoverage(o: CoverageInput): Promise<CoverageFinding[]> {
  const tree = await commitTree(o.git, o.commit);
  const inputs = await imageInputs(tree, o);
  const folders = new Set<string>();
  for (const path of tree.files.keys()) {
    const [root, child, ...rest] = path.split('/');
    if (root !== undefined && child !== undefined && rest.length > 0 && COVERAGE_ROOTS.includes(root)) folders.add(`${root}/${child}`);
  }
  const covered = (folder: string): boolean => inputs.some((p) => p.startsWith(`${folder}/`)) || (o.ignore ?? []).some((g) => pathMatches(folder, g));
  return [...folders]
    .sort()
    .filter((f) => !covered(f))
    .map((folder) => ({ folder, message: `${folder} is an input of no app image. Add it to inputs of the images step, or to its ignore list.` }));
}
