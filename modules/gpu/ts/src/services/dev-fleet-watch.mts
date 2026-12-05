// The code watch of the `gpu-image` targets of a `lw dev` run: the code paths and the
// recipe folder of section `gpu-image`, the targets that the pools of the run use, the `lw-gpu`
// config file of the run, and the publish of an overlay with `lw-gpu update`.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse, stringify, TomlError } from 'smol-toml';
import { isTable, type Table } from './dev-fleet-table.mts';

/** The result of one Python console script. */
export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** The code watch of a run, as `dev` runs it: what to hash, the targets, and the publish of one. */
export interface FleetCodeWatch {
  code: string[];
  base: string[];
  targets: Record<string, string[]>;
  publish(target: string, run: (args: string[]) => Promise<RunResult>): Promise<string>;
  baseChanged(target: string): string;
}

/** What the code watch reads: the input of the plan, the plan, the pools of the run and a private folder. */
interface WatchInput {
  root: string;
  installed: string[];
  sectionOf(module: string): Table;
  plan: { shapes: Record<string, Table>; pools: Record<string, Table> };
  pools: string[];
  dir: string;
}

/** The `gpu-image` paths of a project: the code paths, the recipe folder and `images.toml`, as absolute paths. */
export interface ImagePaths {
  code: string[];
  recipes: string;
}

/** The paths of section `gpu-image`: `root` (`.`), `code` (`["src"]`) and `recipes` (`gpu`), from the project root. */
export function imagePaths(projectRoot: string, section: Table): ImagePaths {
  const root = join(projectRoot, typeof section.root === 'string' ? section.root : '.');
  const code = Array.isArray(section.code) ? section.code.filter((c): c is string => typeof c === 'string') : ['src'];
  return { code: code.map((c) => join(root, c)), recipes: join(root, typeof section.recipes === 'string' ? section.recipes : 'gpu') };
}

/** The repository of `<repository>[:<tag>][@<digest>]`. A port in the host is not a tag. */
export function repositoryOf(image: string): string {
  const name = image.split('@')[0]!;
  const colon = name.lastIndexOf(':');
  return colon > name.lastIndexOf('/') ? name.slice(0, colon) : name;
}

/**
 * The `gpu-image` targets that the pools `pools` use, with their pools. A pool uses a target when
 * its image (the pool `image`, else the shape `image`) is in the repository of the target:
 * `repository` of `[target.<name>]`, else `<gpu-image.repository>-<name>`.
 */
export async function poolTargets(paths: ImagePaths, section: Table, plan: WatchInput['plan'], pools: string[]): Promise<Record<string, string[]>> {
  const file = join(paths.recipes, 'images.toml');
  let images: Table;
  try {
    images = parse(await readFile(file, 'utf8')) as Table;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return {};
    if (cause instanceof TomlError) throw new LaunchwrightError('dev.fleet.images', `${file} is not valid TOML.`, { cause, context: { file } });
    throw cause;
  }
  const targets = isTable(images.target) ? images.target : {};
  const out: Record<string, string[]> = {};
  for (const [name, target] of Object.entries(targets)) {
    const own = isTable(target) && typeof target.repository === 'string' ? target.repository : undefined;
    const repository = own ?? (typeof section.repository === 'string' ? `${section.repository}-${name}` : undefined);
    const using = pools.filter((p) => {
      const pool = plan.pools[p] ?? {};
      const shape = typeof pool.shape === 'string' ? (plan.shapes[pool.shape] ?? {}) : {};
      const image = typeof pool.image === 'string' ? pool.image : typeof shape.image === 'string' ? shape.image : undefined;
      return image !== undefined && repository !== undefined && repositoryOf(image) === repository;
    });
    if (using.length > 0) out[name] = using;
  }
  return out;
}

/** Writes the TOML config of `lw-gpu` (sections `gpu-image` and `storage`) into the private folder `dir`. */
async function writeImageConfig(dir: string, image: Table, storage: Table): Promise<string> {
  const file = join(dir, 'gpu-image.config.toml');
  try {
    await writeFile(file, stringify({ 'gpu-image': image, ...(Object.keys(storage).length > 0 ? { storage } : {}) }), { mode: 0o600 });
  } catch (cause) {
    throw new LaunchwrightError('dev.config.write', 'Cannot write the lw-gpu config file of the code watch.', { cause });
  }
  return file;
}

function lastLine(text: string): string {
  return text.trim().split('\n').at(-1) ?? '';
}

/** Publishes the code overlay of `target` with `lw-gpu update`. Gives the halves `base` and `code`. Throws `dev.fleet.publish`. */
export async function publishOverlay(run: (args: string[]) => Promise<RunResult>, config: string, target: string): Promise<{ base: string; code: string }> {
  const r = await run(['lw-gpu', '--config', config, 'update', target]);
  const match = /^published (\S+) ([0-9a-f]{12})\/([0-9a-f]{12}) /m.exec(r.stdout);
  if (r.code !== 0 || !match) {
    throw new LaunchwrightError('dev.fleet.publish', `lw-gpu update ${target} failed: ${lastLine(r.stderr) || lastLine(r.stdout) || `exit code ${r.code}`}`, { context: { target, code: r.code } });
  }
  return { base: match[2]!, code: match[3]! };
}

/**
 * The code watch of the run, undefined without module `gpu-image`, or the reason when no target
 * serves a pool of the run.
 */
export async function imageCodeWatch(input: WatchInput): Promise<FleetCodeWatch | string | undefined> {
  if (!input.installed.includes('gpu-image')) return undefined;
  const image = input.sectionOf('gpu-image');
  const paths = imagePaths(input.root, image);
  const targets = await poolTargets(paths, image, input.plan, input.pools);
  if (Object.keys(targets).length === 0) return 'no gpu-image target serves a pool of this run';
  const config = await writeImageConfig(input.dir, image, input.sectionOf('storage'));
  return {
    code: paths.code,
    base: [paths.recipes],
    targets,
    publish: async (target, run) => (await publishOverlay(run, config, target)).code,
    baseChanged: (target) => `base changed for ${target}: run lw gpu build ${target}; hosts keep the old base`,
  };
}
