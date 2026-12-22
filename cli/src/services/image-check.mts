// The image rules of `lw check`: the layer order of each Dockerfile that builds an app or that an
// `images` step of the deploy environments names. It reads the files as text and starts no Docker.
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { dockerLayerFindings } from '@launchwrighthq/kernel';
import { appDir, type ProjectFinding } from '../commands/check.mts';
import { readProjectApps } from '../config-apps.mts';
import { isFile, parseTomlFile } from '../files.mts';
import { contextMatches } from './build-context.mts';
import type { SsrAllowance } from './ssr-check.mts';

const ENVIRONMENTS_FILE = 'deploy/environments.toml';

type Table = Record<string, unknown>;

/** Where an image builds. The Dockerfile and the build context are relative to the project root. */
interface ImageBuild {
  dockerfile: string;
  context: string;
  /** The value of the build arg `LW_APP_PATH`: the folder of the app, or the context of an extra image. */
  appPath: string;
}

/** The value as a table. Another shape gives an empty one: the `deploy` module reports the shape of its file. */
function table(value: unknown): Table {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Table) : {};
}

/** The settings of each step of kind `images` in the environments file. No file gives no step. */
async function imagesSteps(root: string): Promise<Table[]> {
  const file = join(root, ENVIRONMENTS_FILE);
  if (!(await isFile(file))) return [];
  const environments = Object.values(table((await parseTomlFile(file)).environments));
  const steps = environments.flatMap((environment) => table(environment).steps ?? []);
  return steps.map(table).filter((step) => step.kind === 'images');
}

/** The build of a `build` or `extra` entry, or undefined when the entry names no Dockerfile and has no app folder. */
function buildOf(entry: unknown, appFolder?: string): ImageBuild | undefined {
  const { dockerfile = appFolder === undefined ? undefined : `${appFolder}/Dockerfile`, context = '.' } = table(entry);
  return typeof dockerfile === 'string' && typeof context === 'string' ? { dockerfile, context, appPath: appFolder ?? context } : undefined;
}

/**
 * The builds of one app. `images.yml` builds the default Dockerfile from the project root also when
 * the `build` entry of a step names another file, so both files count.
 */
function appBuilds(entry: unknown, folder: string, runtime: unknown): Array<ImageBuild | undefined> {
  const build = buildOf(entry, folder);
  const standard = buildOf(undefined, folder);
  const hasStandard = runtime === 'node' || runtime === 'python';
  return hasStandard && build?.dockerfile !== standard?.dockerfile ? [build, standard] : [build];
}

/** The images that `step` can build: the builds of each app, and each extra image. */
function stepBuilds(step: Table, apps: Record<string, Table>): Array<ImageBuild | undefined> {
  const build = table(step.build);
  const names = Object.keys(apps).filter((name) => name in build || apps[name]?.runtime === 'node' || apps[name]?.runtime === 'python');
  const unknown = Object.keys(build).filter((name) => !(name in apps));
  return [
    ...names.flatMap((name) => appBuilds(build[name], appDir(name, apps[name]?.path), apps[name]?.runtime)),
    ...unknown.map((name) => buildOf(build[name])),
    ...Object.values(table(step.extra)).map((entry) => buildOf(entry)),
  ];
}

function insideProject(path: string): boolean {
  return !posix.isAbsolute(path) && path !== '..' && !path.startsWith('../');
}

/** Each build of the project once. A build with a path that leaves the project is left out. */
async function imageBuilds(root: string): Promise<ImageBuild[]> {
  const apps = await readProjectApps(root);
  const steps = await imagesSteps(root);
  const builds = new Map<string, ImageBuild>();
  // A project with no images step builds the default Dockerfile of each app.
  for (const build of (steps.length === 0 ? [{}] : steps).flatMap((step) => stepBuilds(step, apps))) {
    if (build === undefined) continue;
    const dockerfile = posix.normalize(build.dockerfile);
    const context = posix.normalize(build.context);
    const { appPath } = build;
    if (insideProject(dockerfile) && insideProject(context)) builds.set(JSON.stringify([dockerfile, context, appPath]), { dockerfile, context, appPath });
  }
  return [...builds.values()];
}

/**
 * The findings of rules `image.layer-order` and `image.stamp-order` in each Dockerfile of the
 * project, and the findings that an `lw-allow` comment turns into allowances. A missing Dockerfile
 * gives no finding. A broken environments file throws `CliError`.
 */
export async function checkImageLayers(root: string): Promise<{ findings: ProjectFinding[]; allowances: SsrAllowance[] }> {
  const findings = new Map<string, ProjectFinding>();
  const allowances = new Map<string, SsrAllowance>();
  for (const { dockerfile: file, context, appPath } of await imageBuilds(root)) {
    if (!(await isFile(join(root, file)))) continue;
    const text = await readFile(join(root, file), 'utf8');
    const matches = await contextMatches(join(root, context), join(root, file));
    for (const { rule, line, message, allowed } of dockerLayerFindings(text, { matches, appPath })) {
      // Two contexts or two apps of one file can give the same finding.
      const key = JSON.stringify([file, rule, line]);
      if (allowed === undefined) findings.set(key, { file, rule, message });
      else allowances.set(key, { file, line, rule, reason: allowed });
    }
  }
  return { findings: [...findings.values()], allowances: [...allowances.values()] };
}
