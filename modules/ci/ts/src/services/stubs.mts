// The workflow stubs: `gate.yml`, `release.yml` and `images.yml`, rendered for the runner that
// config `ci.runner` picks. `deploy-workflow.mts` writes `deploy.yml` from the environments file.
// A rendered file belongs to the project, so `lw ci workflows` writes a missing file and keeps a
// changed one unless it is forced.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError, resolveApps, type ResolvedApp } from '@launchwrighthq/kernel';
import type { CiConfig } from '../config.mts';

/** The placeholder in the stubs that the `runs-on` value replaces. */
export const RUNS_ON_PLACEHOLDER = '__LW_RUNS_ON__';

/** The placeholders of the `lw test` shard count (`4`) and of the shard list (`[1, 2, 3, 4]`). */
export const TEST_SHARDS_PLACEHOLDER = '__LW_TEST_SHARDS__';
export const TEST_SHARD_LIST_PLACEHOLDER = '__LW_TEST_SHARD_LIST__';

/** The placeholder of the image matrix of `images.yml`: one `{ name, path }` per app with an image. */
export const APP_MATRIX_PLACEHOLDER = '__LW_APP_MATRIX__';

/** The placeholder of the Python module that the image stub of a Python app runs by default. */
export const APP_MODULE_PLACEHOLDER = '__LW_APP_MODULE__';

/** An app with its own image: the apps of runtime node and python. */
export interface ImageApp {
  name: string;
  runtime: 'node' | 'python';
  path: string;
}

/** The apps with an image, in config order. A web app has none: the node app that serves it carries its files. */
export function imageApps(apps: ResolvedApp[]): ImageApp[] {
  return apps.flatMap((a) => (a.runtime === 'web' ? [] : [{ name: a.name, runtime: a.runtime, path: a.path }]));
}

/** The apps with an image of a project with no `apps` section: the default apps of the kernel. */
export const DEFAULT_IMAGE_APPS: ImageApp[] = imageApps(resolveApps({}));

/**
 * The fixed shape of the `deploy.yml` stub. `ah deploy-status` reads
 * these names, so the harness module writes them into the `[deploy]` section of
 * `.agents/harness.toml`: `jobs` in run order, `moves` (job to the surface it changes),
 * `serving` (job to the surface that serves after it succeeds) and `noop` (jobs whose success
 * can change nothing). `runName` gives the run name of one target.
 */
export const DEPLOY_WORKFLOW = {
  file: 'deploy.yml',
  jobs: ['stamp', 'gate', 'build', 'migrate', 'apply', 'verify'],
  moves: { build: 'image', migrate: 'database', apply: 'nodes' },
  serving: { apply: 'nodes' },
  noop: ['migrate'],
  runName: (target: string): string => `deploy ${target}`,
} as const;

/** The runner label of each runner choice. `self-hosted` has none: it takes `ci.labels`. */
export const RUNNER_LABELS = { github: 'ubuntu-24.04', ubicloud: 'ubicloud-standard-4' } as const;

/**
 * The folder of the stub workflows. A published package carries `stubs/` in its own folder
 * (`<package>/stubs`). In the framework repo, `stubs/` sits next to `ts/` (`modules/ci/stubs`).
 */
export const STUBS_DIR = stubsDir();

function stubsDir(): string {
  const published = fileURLToPath(new URL('../../stubs/.github/workflows/', import.meta.url));
  const repo = fileURLToPath(new URL('../../../stubs/.github/workflows/', import.meta.url));
  return existsSync(published) ? published : repo;
}

/** The `runs-on` labels for a config: `ci.labels` when set, else the label of `ci.runner`. */
export function runsOn(cfg: Pick<CiConfig, 'runner' | 'labels'>): string[] {
  if (cfg.labels.length > 0) return cfg.labels;
  if (cfg.runner === 'self-hosted') throw new LaunchwrightError('ci.runner.labels', 'runner self-hosted needs ci.labels', { context: { key: 'ci.labels' } });
  return [RUNNER_LABELS[cfg.runner]];
}

/**
 * One stub with the placeholders replaced: `runs-on` as a plain label or a flow list for more
 * than one, the `lw test` shard count and list, and the image matrix of `apps` as a JSON list.
 */
export function renderStub(text: string, labels: string[], testShards: number, apps: ImageApp[] = DEFAULT_IMAGE_APPS): string {
  const value = labels.length === 1 ? (labels[0] as string) : `[${labels.join(', ')}]`;
  const list = `[${Array.from({ length: testShards }, (_, i) => i + 1).join(', ')}]`;
  const matrix = JSON.stringify(apps.map((a) => ({ name: a.name, path: a.path })));
  return text
    .replaceAll(RUNS_ON_PLACEHOLDER, value)
    .replaceAll(TEST_SHARD_LIST_PLACEHOLDER, list)
    .replaceAll(TEST_SHARDS_PLACEHOLDER, String(testShards))
    .replaceAll(APP_MATRIX_PLACEHOLDER, matrix);
}

/** Every stub rendered for `cfg` and the apps with an image, by file name, sorted. */
export async function renderStubs(cfg: Pick<CiConfig, 'runner' | 'labels' | 'testShards'>, stubsDir = STUBS_DIR, apps: ImageApp[] = DEFAULT_IMAGE_APPS): Promise<Array<{ file: string; text: string }>> {
  const labels = runsOn(cfg);
  const files = (await readdir(stubsDir)).filter((f) => f.endsWith('.yml')).sort();
  return Promise.all(files.map(async (file) => ({ file, text: renderStub(await readFile(join(stubsDir, file), 'utf8'), labels, cfg.testShards, apps) })));
}

export type StubState = 'written' | 'same' | 'kept' | 'missing' | 'differs';

export interface WriteStubsOptions {
  /** The folder to write, for example `<project>/.github/workflows`. */
  dir: string;
  /** Overwrites a file that differs from its stub. */
  force?: boolean;
  /** Writes nothing and reports `missing` or `differs` for each file that is not the same. */
  check?: boolean;
  stubsDir?: string;
  /** The apps with an image. Default: `DEFAULT_IMAGE_APPS`. */
  apps?: ImageApp[];
}

/** Writes one rendered stub at `path` by the rules of `WriteStubsOptions` and gives its state. */
export async function writeStub(path: string, text: string, opts: Pick<WriteStubsOptions, 'force' | 'check'>): Promise<StubState> {
  const current = await readFile(path, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw new LaunchwrightError('ci.stubs.read', `cannot read ${path}`, { cause: err });
  });
  if (current === text) return 'same';
  if (opts.check) return current === null ? 'missing' : 'differs';
  if (current !== null && !opts.force) return 'kept';
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return 'written';
}

/** Writes the rendered stubs and reports the state of each file. */
export async function writeStubs(cfg: Pick<CiConfig, 'runner' | 'labels' | 'testShards'>, opts: WriteStubsOptions): Promise<Array<{ file: string; state: StubState }>> {
  const out: Array<{ file: string; state: StubState }> = [];
  for (const { file, text } of await renderStubs(cfg, opts.stubsDir, opts.apps)) out.push({ file, state: await writeStub(join(opts.dir, file), text, opts) });
  return out;
}

/**
 * The Dockerfile stub that `lw new` copies to the app `api`, relative to the project root. It is
 * the image stub of runtime node, so `lw ci workflows` finds it the same.
 */
export const DOCKERFILE_STUB = 'apps/api/Dockerfile';

/** The ignore file of the image build context, the project root. `lw new` copies it there too. */
export const DOCKERIGNORE_STUB = '.dockerignore';

/** The image stub of a runtime, relative to the stubs folder of the module. */
function runtimeStub(stubsDir: string, runtime: ImageApp['runtime']): string {
  return join(stubsDir, '..', '..', '@runtime', runtime, 'Dockerfile');
}

/**
 * Writes `<app path>/Dockerfile` for each app with an image, by the rules of `writeStubs`: the
 * image stub of its runtime. In the stub of a Python app, `APP_MODULE_PLACEHOLDER` becomes the app
 * name with each `-` as `_`, the module of its default process. With one app or more, it also
 * writes `.dockerignore` at the root, the build context of every image.
 */
export async function writeDockerfiles(root: string, apps: ImageApp[], opts: Pick<WriteStubsOptions, 'force' | 'check' | 'stubsDir'> = {}): Promise<Array<{ file: string; state: StubState }>> {
  const out: Array<{ file: string; state: StubState }> = [];
  const stubs = opts.stubsDir ?? STUBS_DIR;
  for (const app of apps) {
    const text = await readStub(runtimeStub(stubs, app.runtime));
    const file = `${app.path}/Dockerfile`;
    out.push({ file, state: await writeStub(join(root, file), text.replaceAll(APP_MODULE_PLACEHOLDER, app.name.replaceAll('-', '_')), opts) });
  }
  if (apps.length > 0) {
    const text = await readStub(join(stubs, '..', '..', DOCKERIGNORE_STUB));
    out.push({ file: DOCKERIGNORE_STUB, state: await writeStub(join(root, DOCKERIGNORE_STUB), text, opts) });
  }
  return out;
}

async function readStub(stub: string): Promise<string> {
  return readFile(stub, 'utf8').catch((cause: unknown) => {
    throw new LaunchwrightError('ci.stubs.read', `cannot read the stub ${stub}`, { cause });
  });
}
