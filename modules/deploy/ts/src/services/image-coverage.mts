// The image coverage check: each project folder is an input of some image, or is ignored by name.
import type { GitRunner } from './commit-rule.mts';
import { commitTree } from './commit-tree.mts';
import { appInputs, DEFAULT_PLATFORMS, imageApps, pathMatches, treeApps } from './image-inputs.mts';
import { imageWebApps } from './ssr-bundle.mts';
import { workspacePackages } from './workspace-graph.mts';

/** The folders whose first-level subfolders the check covers. */
export const COVERAGE_ROOTS: readonly string[] = ['apps', 'packages', 'modules'];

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
  /** `ignore` of the `images` step: folders that no image needs. */
  ignore?: readonly string[];
}

/**
 * One finding for each folder `apps/<x>`, `packages/<x>` or `modules/<x>` of the commit that holds
 * no input of any app image and matches no ignore glob. A project test fails on any finding.
 */
export async function checkImageCoverage(o: CoverageInput): Promise<CoverageFinding[]> {
  const tree = await commitTree(o.git, o.commit);
  const all = await treeApps(tree);
  const apps = await imageApps(tree);
  const packages = await workspacePackages(tree);
  const inputs = new Set<string>();
  for (const name of o.apps ?? [...apps.keys()]) {
    const app = apps.get(name);
    if (app === undefined) continue;
    const found = await appInputs(tree, packages, { app: name, path: app.path, platforms: DEFAULT_PLATFORMS, extra: o.inputs?.[name] ?? [], serves: (await imageWebApps(tree, all, app)).map((w) => w.path) });
    for (const f of found.files) inputs.add(f.path);
  }
  const folders = new Set<string>();
  for (const path of tree.files.keys()) {
    const [root, child, ...rest] = path.split('/');
    if (root !== undefined && child !== undefined && rest.length > 0 && COVERAGE_ROOTS.includes(root)) folders.add(`${root}/${child}`);
  }
  const covered = (folder: string): boolean => [...inputs].some((p) => p.startsWith(`${folder}/`)) || (o.ignore ?? []).some((g) => pathMatches(folder, g));
  return [...folders]
    .sort()
    .filter((f) => !covered(f))
    .map((folder) => ({ folder, message: `${folder} is an input of no app image. Add it to inputs of the images step, or to its ignore list.` }));
}
